import { execFile } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface AutoCommitOptions {
  repoRoot: string;
  idleSec?: number;
  push?: boolean;
  remote?: string;
  branch?: string;
  credentialsFile?: string;
  pollMs?: number;
}

export interface AutoCommitStatus {
  enabled: true;
  push: boolean;
  lastCommit: string | null;
  lastPush: string | null;
  lastError: string | null;
}

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

interface PendingItem {
  author?: string;
  entity_id?: string;
  file_path?: string;
  field_path?: string;
  op?: string;
  note?: string;
  after?: { kind?: string } | null;
  timestamp?: string;
}

/** One attributed change, used for commit messages and for mapping files to authors. */
interface ChangeRecord {
  author: string;
  verb: string;
  target: string;
  paths: string[];
  time: string;
}

interface AuthorGroup {
  author: string;
  coAuthors: string[];
  paths: string[];
  records: ChangeRecord[];
  /** Stage the whole tree (single-author batch) instead of only this author's paths. */
  wholeTree: boolean;
}

const CREDENTIALS_NAME = ".git-credentials";
const PENDING_PATH = ".story-editor/pending.json";
const REVIEWS_PATH = ".story-editor/reviews.json";
const CHANGESETS_DIR = ".story-editor/changesets/";
const FALLBACK_AUTHOR = "editor";

function runGit(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise((done) => {
    execFile(
      "git",
      args,
      { cwd, maxBuffer: 50 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (err, stdout, stderr) => done({ ok: !err, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
}

function splitZ(output: string): string[] {
  return output.split("\0").filter((part) => part.length > 0);
}

function parseFrontmatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (field) fields[field[1]] = field[2].trim().replace(/^["']|["']$/g, "");
  }
  return fields;
}

function parseJson(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function readPendingItems(text: string | null): PendingItem[] {
  const doc = parseJson(text);
  return doc && Array.isArray(doc.items) ? (doc.items as PendingItem[]) : [];
}

function itemKey(item: PendingItem): string {
  return JSON.stringify([item.entity_id, item.file_path, item.field_path, item.timestamp, item.author, item.note]);
}

function describeNoteAction(item: PendingItem): string {
  const action = (item.note ?? "note:create").replace(/^note:/, "");
  if (action === "create") return item.after?.kind === "suggestion" ? "suggestion" : "note";
  if (action === "reply") return "reply on";
  return `${action} note`;
}

function pluralize(verb: string): string {
  return verb === "suggestion" || verb === "note" ? `${verb}s` : verb;
}

/** Builds e.g. "muse: 3 suggestions on scene:copper-mill" or "fable: edit scene:x body". */
export function buildCommitMessage(author: string, records: ChangeRecord[], fileCount: number): string {
  if (records.length === 0) {
    return `${author}: edit ${fileCount} file${fileCount === 1 ? "" : "s"}`;
  }
  const groups = new Map<string, { verb: string; targets: Set<string>; count: number }>();
  for (const record of records) {
    const group = groups.get(record.verb) ?? { verb: record.verb, targets: new Set<string>(), count: 0 };
    group.count++;
    if (record.target) group.targets.add(record.target);
    groups.set(record.verb, group);
  }
  const parts = [...groups.values()].map((group) => {
    const countable = group.verb === "suggestion" || group.verb === "note";
    const label = countable && group.count > 1 ? `${group.count} ${pluralize(group.verb)}` : group.verb;
    const targets = [...group.targets];
    if (targets.length === 0) return label;
    const on = group.verb === "suggestion" || group.verb === "note" ? " on " : " ";
    return `${label}${on}${targets.length === 1 ? targets[0] : `${targets.length} entities`}`;
  });
  return `${author}: ${parts.slice(0, 3).join(", ")}`;
}

export function authorEmail(author: string): string {
  const local = author.toLowerCase().replace(/[^a-z0-9._+-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return `${local || FALLBACK_AUTHOR}@etostudio.local`;
}

export class AutoCommitter {
  readonly repoRoot: string;
  private readonly idleMs: number;
  private readonly pushEnabled: boolean;
  private readonly remote: string;
  private readonly branch: string;
  private readonly credentialsFile?: string;
  private readonly pollMs: number;
  private timer: NodeJS.Timeout | null = null;
  private watcher: FSWatcher | null = null;
  private lastFingerprint = "";
  private lastChangeAt = 0;
  private running: Promise<void> | null = null;
  private stopped = false;
  private lastCommit: string | null = null;
  private lastPush: string | null = null;
  private lastError: string | null = null;
  private blockedFingerprint: string | null = null;

  constructor(options: AutoCommitOptions) {
    this.repoRoot = resolve(options.repoRoot);
    this.idleMs = Math.max(0, options.idleSec ?? 30) * 1000;
    this.pushEnabled = Boolean(options.push);
    this.remote = options.remote || "origin";
    this.branch = options.branch || "main";
    this.credentialsFile = options.credentialsFile || undefined;
    this.pollMs = options.pollMs ?? Math.min(2000, Math.max(100, this.idleMs / 4));
  }

  getStatus(): AutoCommitStatus {
    return {
      enabled: true,
      push: this.pushEnabled,
      lastCommit: this.lastCommit,
      lastPush: this.lastPush,
      lastError: this.lastError,
    };
  }

  async start(): Promise<boolean> {
    const inside = await this.git(["rev-parse", "--is-inside-work-tree"]);
    if (!inside.ok || inside.stdout.trim() !== "true") {
      this.log("auto-commit disabled: story folder is not a git working tree");
      return false;
    }
    await this.excludeCredentials();
    this.lastFingerprint = await this.fingerprint();
    if (this.lastFingerprint) this.lastChangeAt = Date.now();
    try {
      this.watcher = watch(this.repoRoot, { recursive: true }, (_event, filename) => {
        if (filename && String(filename).split(/[\\/]/).includes(".git")) return;
        void this.tick();
      });
      this.watcher.on("error", () => {});
    } catch {
      // Polling still catches external edits if watching is unavailable.
    }
    this.schedulePoll();
    this.log(
      `auto-commit enabled (idle ${this.idleMs / 1000}s, push ${this.pushEnabled ? `${this.remote} ${this.branch}` : "off"})`,
    );
    return true;
  }

  /** Called after a successful MCP write so the idle timer restarts. */
  notifyWrite(): void {
    this.lastChangeAt = Date.now();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.watcher?.close();
    if (this.running) await this.running;
  }

  private git(args: string[], network = false): Promise<GitResult> {
    const config: string[] = [];
    if (network && this.credentialsFile) {
      config.push("-c", "credential.helper=", "-c", `credential.helper=store --file ${this.credentialsFile}`);
    }
    return runGit(this.repoRoot, [...config, ...args]);
  }

  private log(message: string): void {
    process.stderr.write(`storyboard-mcp: ${message}\n`);
  }

  private setError(message: string): void {
    this.lastError = message;
    this.log(message);
  }

  private schedulePoll(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedulePoll());
    }, this.pollMs);
    this.timer.unref();
  }

  private isExcluded(path: string): boolean {
    const name = path.split("/").pop() ?? path;
    return name === CREDENTIALS_NAME || /\.tmp-\d+-/.test(name);
  }

  private async fingerprint(): Promise<string> {
    const parts: string[] = [];
    for (const [code, path] of await this.statusEntries()) {
      let stamp = "missing";
      try {
        const stats = statSync(join(this.repoRoot, path));
        stamp = `${stats.mtimeMs}:${stats.size}`;
      } catch {
        // Deleted file.
      }
      parts.push(`${code} ${path} ${stamp}`);
    }
    return parts.sort().join("\n");
  }

  private async statusEntries(): Promise<Array<[string, string]>> {
    const status = await this.git(["status", "--porcelain=v1", "-z", "-uall"]);
    if (!status.ok) return [];
    const entries = splitZ(status.stdout);
    const result: Array<[string, string]> = [];
    for (let i = 0; i < entries.length; i++) {
      const code = entries[i].slice(0, 2);
      const path = entries[i].slice(3);
      if (code[0] === "R" || code[0] === "C") {
        const source = entries[++i];
        if (source && !this.isExcluded(source)) result.push([code, source]);
      }
      if (!this.isExcluded(path)) result.push([code, path]);
    }
    return result;
  }

  private async changedPaths(): Promise<string[]> {
    return [...new Set((await this.statusEntries()).map(([, path]) => path))];
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.running) return;
    const fingerprint = await this.fingerprint();
    if (fingerprint !== this.lastFingerprint) {
      this.lastFingerprint = fingerprint;
      this.lastChangeAt = Date.now();
    }
    if (!fingerprint || fingerprint === this.blockedFingerprint || Date.now() - this.lastChangeAt < this.idleMs) return;
    this.running = this.commitBatch()
      .catch((err) => this.setError(`auto-commit failed: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => {
        this.running = null;
      });
    await this.running;
  }

  /** Adds .git-credentials to .git/info/exclude so it is never committed, even if it sits inside the story repo. */
  private async excludeCredentials(): Promise<void> {
    const excludePath = join(await this.gitDir(), "info", "exclude");
    const current = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
    const lines = current.split(/\r?\n/);
    const missing = [CREDENTIALS_NAME, "*.tmp-*"].filter((pattern) => !lines.includes(pattern));
    if (missing.length === 0) return;
    mkdirSync(dirname(excludePath), { recursive: true });
    appendFileSync(excludePath, `${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
  }

  private async commitBatch(): Promise<void> {
    if (!(await this.fingerprint())) return;
    const sync = await this.syncWithRemote();
    if (sync === "conflict") {
      // Wait for someone to change the tree again before retrying, so conflicts are not retried in a loop.
      this.blockedFingerprint = await this.fingerprint();
      this.lastFingerprint = this.blockedFingerprint;
      return;
    }
    const groups = await this.planCommits();
    let committed = 0;
    for (const group of groups) {
      if (await this.commitGroup(group)) committed++;
    }
    this.lastFingerprint = await this.fingerprint();
    this.lastChangeAt = Date.now();
    if (this.pushEnabled && sync === "ok" && committed > 0) await this.pushCommits();
  }

  private async gitDir(): Promise<string> {
    return (await this.git(["rev-parse", "--absolute-git-dir"])).stdout.trim();
  }

  private async hasConflicts(): Promise<boolean> {
    return (await this.git(["ls-files", "-u"])).stdout.trim().length > 0;
  }

  /** Pulls remote commits; returns false when sync failed and pushing must be skipped. */
  private async syncWithRemote(): Promise<"ok" | "conflict" | "unavailable"> {
    if (!(await this.git(["remote", "get-url", this.remote])).ok) return "unavailable";
    const before = await this.snapshotDirtyFiles();
    const headBefore = (await this.git(["rev-parse", "HEAD"])).stdout.trim();

    const rebase = await this.git(["pull", "--rebase", "--autostash", this.remote, this.branch], true);
    const gitDir = await this.gitDir();
    const rebaseInProgress = existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply"));
    if (rebase.ok && !rebaseInProgress && !(await this.hasConflicts())) return "ok";
    if (rebaseInProgress) await this.git(["rebase", "--abort"]);

    let ffError = "";
    if (!(await this.hasConflicts())) {
      const ffOnly = await this.git(["pull", "--ff-only", this.remote, this.branch], true);
      if (ffOnly.ok && !(await this.hasConflicts())) return "ok";
      ffError = ffOnly.stderr;
    }

    const output = `${rebase.stderr}\n${rebase.stdout}\n${ffError}`;
    const conflicted = (await this.hasConflicts()) || /conflict|would be overwritten|diverging/i.test(output);
    if (!conflicted) {
      // Network or auth failure: still commit locally, but do not push.
      this.setError(`auto-commit: could not reach ${this.remote}/${this.branch}: ${output.trim().split("\n").filter(Boolean).slice(-1)[0] ?? ""}`);
      return "unavailable";
    }

    await this.restoreLocalChanges(before, headBefore);
    const detail = (rebase.stderr || rebase.stdout).trim().split("\n").filter(Boolean).slice(-2).join(" ");
    this.setError(
      `auto-commit: could not sync with ${this.remote}/${this.branch}; local changes kept uncommitted. ${detail}`,
    );
    return "conflict";
  }

  private async snapshotDirtyFiles(): Promise<Map<string, Buffer | null>> {
    const snapshot = new Map<string, Buffer | null>();
    for (const path of await this.changedPaths()) {
      const abs = join(this.repoRoot, path);
      snapshot.set(path, existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs) : null);
    }
    return snapshot;
  }

  /** Clears a conflicted sync so the working tree holds the local changes again, without conflict markers. */
  private async restoreLocalChanges(before: Map<string, Buffer | null>, headBefore: string): Promise<void> {
    if ((await this.git(["rev-parse", "HEAD"])).stdout.trim() !== headBefore) {
      const stashList = await this.git(["stash", "list", "--format=%gd %gs"]);
      const autostash = stashList.stdout.split("\n").find((line) => line.includes("autostash"));
      if (autostash) await this.git(["stash", "drop", autostash.split(" ")[0]]);
    }
    await this.git(["reset", "-q", "--mixed", "HEAD"]);
    for (const [path, content] of before) {
      const abs = join(this.repoRoot, path);
      if (content === null) {
        rmSync(abs, { force: true });
      } else {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
    }
  }

  private async headText(path: string): Promise<string | null> {
    const shown = await this.git(["show", `HEAD:${path}`]);
    return shown.ok ? shown.stdout : null;
  }

  private workText(path: string): string | null {
    const abs = join(this.repoRoot, path);
    return existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf8") : null;
  }

  private async collectRecords(paths: string[]): Promise<ChangeRecord[]> {
    const records: ChangeRecord[] = [];
    const headItems = new Set(readPendingItems(await this.headText(PENDING_PATH)).map(itemKey));
    for (const item of readPendingItems(this.workText(PENDING_PATH))) {
      if (headItems.has(itemKey(item)) || !item.author) continue;
      records.push(this.recordFromPending(item));
    }

    for (const path of paths.filter((candidate) => candidate.startsWith(CHANGESETS_DIR))) {
      const payload = parseJson(this.workText(path));
      if (!payload || typeof payload.author !== "string") continue;
      const changes = Array.isArray(payload.changes) ? (payload.changes as PendingItem[]) : [];
      const targets = [...new Set(changes.map((change) => change.entity_id).filter((id): id is string => Boolean(id)))];
      records.push({
        author: payload.author,
        verb: "change-set",
        target: targets.length === 1 ? targets[0] : `${targets.length} entities`,
        paths: [path, PENDING_PATH],
        time: String(payload.created_at ?? ""),
      });
    }

    if (paths.includes(REVIEWS_PATH)) {
      const head = parseJson(await this.headText(REVIEWS_PATH)) ?? {};
      const current = parseJson(this.workText(REVIEWS_PATH)) ?? {};
      for (const agent of new Set([...Object.keys(head), ...Object.keys(current)])) {
        if (JSON.stringify(head[agent]) === JSON.stringify(current[agent])) continue;
        records.push({ author: agent, verb: "mark reviewed", target: "", paths: [REVIEWS_PATH], time: "" });
      }
    }
    return records.sort((a, b) => a.time.localeCompare(b.time));
  }

  private recordFromPending(item: PendingItem): ChangeRecord {
    const entity = item.entity_id ?? "";
    const paths = [item.file_path, PENDING_PATH].filter((path): path is string => Boolean(path));
    const base = { author: item.author ?? FALLBACK_AUTHOR, paths, time: item.timestamp ?? "" };
    if (item.op === "move") return { ...base, verb: "move", target: entity, paths: [PENDING_PATH] };
    if (entity.startsWith("note:")) {
      const noteText = item.file_path ? (this.workText(item.file_path) ?? "") : "";
      const anchor = /^\s+- entity_id:\s*(.+)$/m.exec(noteText);
      return { ...base, verb: describeNoteAction(item), target: anchor ? anchor[1].trim().replace(/^["']|["']$/g, "") : entity };
    }
    const field = item.field_path ?? "";
    return { ...base, verb: "edit", target: `${entity}${field ? ` ${field}` : ""}` };
  }

  private async authorFromFile(path: string): Promise<string | null> {
    const text = this.workText(path) ?? (await this.headText(path));
    if (text === null) return null;
    if (path.startsWith(".notes/")) {
      const head = (await this.headText(path)) ?? "";
      const replyAuthors = (value: string) =>
        [...value.matchAll(/^\s+- author:\s*(.+)$/gm)].map((match) => match[1].trim().replace(/^["']|["']$/g, ""));
      const newReplies = replyAuthors(text).slice(replyAuthors(head).length);
      if (newReplies.length > 0) return newReplies[newReplies.length - 1];
      return parseFrontmatter(text).author ?? null;
    }
    return parseFrontmatter(text).updated_by ?? null;
  }

  private async planCommits(): Promise<AuthorGroup[]> {
    const paths = await this.changedPaths();
    if (paths.length === 0) return [];
    const records = await this.collectRecords(paths);
    const authorsByPath = new Map<string, Set<string>>();
    const addAuthor = (path: string, author: string) => {
      if (!paths.includes(path)) return;
      const authors = authorsByPath.get(path) ?? new Set<string>();
      authors.add(author);
      authorsByPath.set(path, authors);
    };

    for (const record of records) for (const path of record.paths) addAuthor(path, record.author);
    for (const path of paths) {
      if (authorsByPath.has(path) || path.startsWith(".story-editor/")) continue;
      const author = await this.authorFromFile(path);
      if (author) addAuthor(path, author);
    }

    // External prose saved by the editor has no frontmatter; borrow updated_by from an entity changed with it.
    const entityAuthors = new Set(
      paths.filter((path) => !path.startsWith(".story-editor/") && authorsByPath.has(path)).flatMap((path) => [
        ...(authorsByPath.get(path) ?? []),
      ]),
    );

    const orderedAuthors: string[] = [];
    const remember = (author: string) => {
      if (!orderedAuthors.includes(author)) orderedAuthors.push(author);
    };
    for (const record of records) remember(record.author);
    for (const authors of authorsByPath.values()) for (const author of authors) remember(author);
    if (orderedAuthors.length === 0) remember(entityAuthors.size === 1 ? [...entityAuthors][0] : FALLBACK_AUTHOR);

    if (orderedAuthors.length === 1) {
      return [{ author: orderedAuthors[0], coAuthors: [], paths, records, wholeTree: true }];
    }

    // Shared bookkeeping files (.story-editor/) may list several authors; only story files edited by several authors block a split.
    const conflicted = paths.some(
      (path) => !path.startsWith(".story-editor/") && (authorsByPath.get(path)?.size ?? 0) > 1,
    );
    const isShared = (path: string) => !authorsByPath.has(path) || (authorsByPath.get(path)?.size ?? 0) > 1;
    if (conflicted) {
      return [{ author: orderedAuthors[0], coAuthors: orderedAuthors.slice(1), paths, records, wholeTree: true }];
    }

    const shared = paths.filter((path) => !authorsByPath.has(path));
    return orderedAuthors.map((author, index) => ({
      author,
      coAuthors: [],
      paths: [
        ...paths.filter((path) => !isShared(path) && authorsByPath.get(path)?.has(author)),
        ...(index === orderedAuthors.length - 1 ? paths.filter(isShared) : []),
      ],
      records: records.filter((record) => record.author === author),
      wholeTree: false,
    }));
  }

  /** Describes editor saves that left no pending record, from the frontmatter of the staged files. */
  private recordsFromStagedFiles(author: string, stagedPaths: string[]): ChangeRecord[] {
    const records: ChangeRecord[] = [];
    for (const path of stagedPaths) {
      if (path.startsWith(".story-editor/")) continue;
      const fields = parseFrontmatter(this.workText(path) ?? "");
      if (fields.id) records.push({ author, verb: "edit", target: fields.id, paths: [path], time: "" });
    }
    return records;
  }

  private async commitGroup(group: AuthorGroup): Promise<boolean> {
    if (group.paths.length === 0) return false;
    const added = await this.git(["add", "-A", "--", ...(group.wholeTree ? ["."] : group.paths)]);
    if (!added.ok) {
      this.setError(`auto-commit: git add failed: ${added.stderr.trim()}`);
      return false;
    }
    const stagedPaths = splitZ((await this.git(["diff", "--cached", "--name-only", "-z"])).stdout);
    if (stagedPaths.length === 0) return false;

    const records = group.records.length > 0 ? group.records : this.recordsFromStagedFiles(group.author, stagedPaths);
    const message = buildCommitMessage(group.author, records, stagedPaths.length);
    const trailers = group.coAuthors.map((author) => `Co-authored-by: ${author} <${authorEmail(author)}>`);
    const body = trailers.length > 0 ? `${message}\n\n${trailers.join("\n")}` : message;
    const committed = await this.git([
      "commit",
      "-q",
      "--no-verify",
      `--author=${group.author} <${authorEmail(group.author)}>`,
      "-m",
      body,
    ]);
    if (!committed.ok) {
      this.setError(`auto-commit: git commit failed: ${(committed.stderr || committed.stdout).trim()}`);
      return false;
    }
    this.lastCommit = (await this.git(["rev-parse", "--short", "HEAD"])).stdout.trim();
    this.log(`auto-commit ${this.lastCommit}: ${message}`);
    return true;
  }

  private async pushCommits(): Promise<void> {
    if ((await this.syncWithRemote()) !== "ok") return;
    const pushed = await this.git(["push", this.remote, `HEAD:${this.branch}`], true);
    if (!pushed.ok) {
      this.setError(
        `auto-commit: push to ${this.remote}/${this.branch} failed: ${pushed.stderr.trim().split("\n").slice(-2).join(" ")}`,
      );
      return;
    }
    this.lastPush = new Date().toISOString();
    this.lastError = null;
  }
}

/** Returns auto-commit options from flags/env, or null when disabled (always null with --readonly). */
export function readAutoCommitOptions(repoRoot: string, flag: boolean, readonly: boolean): AutoCommitOptions | null {
  const enabled = flag || process.env.AUTO_COMMIT === "1";
  if (!enabled || readonly) return null;
  const idle = Number(process.env.AUTO_COMMIT_IDLE_SEC ?? "30");
  return {
    repoRoot,
    idleSec: Number.isFinite(idle) && idle >= 0 ? idle : 30,
    push: process.env.AUTO_PUSH === "1",
    remote: process.env.AUTO_COMMIT_REMOTE,
    branch: process.env.AUTO_COMMIT_BRANCH,
    credentialsFile: process.env.GIT_CREDENTIALS_FILE || undefined,
  };
}
