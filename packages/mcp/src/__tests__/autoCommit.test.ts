import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AutoCommitter } from "../autoCommit.js";
import { StoryRepoContext } from "../context.js";
import { startHttpServer } from "../httpServer.js";

const FIXTURE_DIR = resolve(process.cwd(), "fixtures/sample-story");
const tempDirs: string[] = [];
const committers: AutoCommitter[] = [];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();
}

function configure(dir: string): void {
  git(dir, "config", "user.name", "chores");
  git(dir, "config", "user.email", "chores@etostudio.local");
  git(dir, "config", "commit.gpgsign", "false");
}

/** Bare remote seeded with the sample story, plus a working clone standing in for the NAS story folder. */
function createStoryClone(): { remote: string; work: string; other: string } {
  const root = mkdtempSync(join(tmpdir(), "storyboard-autocommit-"));
  tempDirs.push(root);
  const remote = join(root, "remote.git");
  const seed = join(root, "seed");
  git(root, "init", "-q", "--bare", "-b", "main", remote);
  git(root, "clone", "-q", remote, seed);
  configure(seed);
  cpSync(FIXTURE_DIR, seed, { recursive: true });
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "seed");
  git(seed, "push", "-q", "origin", "main");
  const work = join(root, "work");
  const other = join(root, "other");
  git(root, "clone", "-q", remote, work);
  git(root, "clone", "-q", remote, other);
  configure(work);
  configure(other);
  return { remote, work, other };
}

async function startCommitter(work: string, options: { push?: boolean; idleSec?: number } = {}): Promise<AutoCommitter> {
  const committer = new AutoCommitter({ repoRoot: work, idleSec: options.idleSec ?? 0.6, push: options.push, pollMs: 100 });
  committers.push(committer);
  await committer.start();
  return committer;
}

async function waitFor(check: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((done) => setTimeout(done, 50));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function commitCount(dir: string): number {
  return Number(git(dir, "rev-list", "--count", "HEAD"));
}

function snapshotRepo(dir: string, prefix = ""): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + entry.name;
    if (entry.isDirectory()) Object.assign(snapshot, snapshotRepo(join(dir, entry.name), `${rel}/`));
    else snapshot[rel] = readFileSync(join(dir, entry.name), "utf8");
  }
  return snapshot;
}

async function connectHttp(url: string, token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "autocommit-test", version: "0.1.0" });
  await client.connect(transport);
  return client;
}

afterEach(async () => {
  while (committers.length > 0) await committers.pop()?.stop();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("storyboard-mcp auto-commit", () => {
  it("debounces external edits, commits as the file author, and pushes", async () => {
    const { remote, work } = createStoryClone();
    const base = commitCount(work);
    await startCommitter(work, { push: true });

    const scene = "outline/series-arc.md";
    const original = readFileSync(join(work, scene), "utf8");
    writeFileSync(join(work, scene), original.replace(/updated_by: .*/, 'updated_by: "eric"') + "\nEditor change.\n");
    await sleep(300);
    writeFileSync(join(work, scene), original.replace(/updated_by: .*/, 'updated_by: "eric"') + "\nEditor change again.\n");
    await sleep(300);
    expect(commitCount(work)).toBe(base);

    await waitFor(() => commitCount(work) === base + 1);
    expect(git(work, "log", "-1", "--format=%an <%ae>|%cn")).toBe("eric <eric@etostudio.local>|chores");
    expect(git(work, "status", "--porcelain")).toBe("");
    await waitFor(() => git(remote, "rev-parse", "main") === git(work, "rev-parse", "HEAD"));
  });

  it("commits MCP note writes as the note author and never commits .git-credentials", async () => {
    const { work } = createStoryClone();
    const base = commitCount(work);
    const ctx = new StoryRepoContext({ repoRoot: work });
    ctx.autoCommit = await startCommitter(work);
    writeFileSync(join(work, ".git-credentials"), "http://chores:secret@example.invalid\n");

    const http = await startHttpServer({ ctx, host: "127.0.0.1", port: 0, token: "full", reviewToken: "review" });
    try {
      const reviewer = await connectHttp(http.url, "review");
      for (const title of ["one", "two", "three"]) {
        const result = await reviewer.callTool({
          name: "add_note",
          arguments: {
            anchors: [{ entity_id: "scene:overflow-grate" }],
            kind: "question",
            body: `Question ${title}?`,
            author: "muse",
            title,
          },
        });
        expect(result.isError).toBeFalsy();
      }
      await waitFor(() => commitCount(work) > base);
      const log = git(work, "log", "--format=%an|%cn|%s", "HEAD~" + (commitCount(work) - base) + "..HEAD");
      expect(log).toContain("muse|chores|muse: 3 notes on scene:overflow-grate");
      expect(git(work, "ls-files")).not.toContain(".git-credentials");
      expect(existsSync(join(work, ".git-credentials"))).toBe(true);

      const health = (await (await fetch(`http://127.0.0.1:${http.port}/health`)).json()) as { autoCommit?: { enabled: boolean } };
      expect(health.autoCommit?.enabled).toBe(true);
    } finally {
      http.server.closeAllConnections();
      await http.close();
    }
  });

  it("splits a batch with several authors into one commit per author", async () => {
    const { work } = createStoryClone();
    const base = commitCount(work);
    const ctx = new StoryRepoContext({ repoRoot: work });
    ctx.autoCommit = await startCommitter(work, { idleSec: 1 });
    const http = await startHttpServer({ ctx, host: "127.0.0.1", port: 0 });
    try {
      const client = await connectHttp(http.url, "");
      await client.callTool({
        name: "add_note",
        arguments: { anchors: [{ entity_id: "scene:overflow-grate" }], kind: "question", body: "Muse?", author: "muse", title: "muse-q" },
      });
      await client.callTool({
        name: "edit_body",
        arguments: { id: "scene:overflow-grate", new_body: "Fable rewrote this scene.", expected_revision: 1, author: "fable" },
      });
      await waitFor(() => commitCount(work) >= base + 2);
      await sleep(300);
      const commits = git(work, "log", `-${commitCount(work) - base}`, "--format=%an|%s").split("\n").reverse();
      expect(commits.map((line) => line.split("|")[0])).toEqual(["muse", "fable"]);
      expect(commits[1]).toContain("fable: edit scene:overflow-grate");
      expect(git(work, "status", "--porcelain")).toBe("");
    } finally {
      http.server.closeAllConnections();
      await http.close();
    }
  });

  it("keeps local changes uncommitted and reports the error on /health when sync conflicts", async () => {
    const { work, other } = createStoryClone();
    const scene = "outline/series-arc.md";
    writeFileSync(join(other, scene), readFileSync(join(other, scene), "utf8") + "\nRemote change.\n");
    git(other, "commit", "-qam", "remote edit");
    git(other, "push", "-q", "origin", "main");

    const base = commitCount(work);
    const committer = await startCommitter(work, { push: true });
    const ctx = new StoryRepoContext({ repoRoot: work });
    ctx.autoCommit = committer;
    const local = readFileSync(join(work, scene), "utf8") + "\nLocal change.\n";
    writeFileSync(join(work, scene), local);

    await waitFor(() => committer.getStatus().lastError !== null);
    expect(committer.getStatus().lastError).toContain("local changes kept uncommitted");
    expect(git(work, "log", "-1", "--format=%s")).toBe("remote edit");
    expect(readFileSync(join(work, scene), "utf8")).toBe(local);
    expect(git(work, "ls-files", "-u")).toBe("");

    const http = await startHttpServer({ ctx, host: "127.0.0.1", port: 0 });
    try {
      const health = (await (await fetch(`http://127.0.0.1:${http.port}/health`)).json()) as {
        ok: boolean;
        autoCommit?: { lastError: string | null };
      };
      expect(health.ok).toBe(true);
      expect(health.autoCommit?.lastError).toContain("could not sync");
    } finally {
      http.server.closeAllConnections();
      await http.close();
    }
  });

  it("does not commit anything when review-role calls are denied", async () => {
    const { work } = createStoryClone();
    const ctx = new StoryRepoContext({ repoRoot: work });
    ctx.autoCommit = await startCommitter(work, { push: true, idleSec: 0.3 });
    const http = await startHttpServer({ ctx, host: "127.0.0.1", port: 0, token: "full", reviewToken: "review" });
    try {
      const reviewer = await connectHttp(http.url, "review");
      const before = snapshotRepo(work);
      for (const name of ["edit_body", "edit_field", "move_scene", "create_entity", "accept_suggestion"]) {
        const denied = await reviewer.callTool({
          name,
          arguments: {
            id: "scene:overflow-grate",
            scene_id: "scene:overflow-grate",
            note_id: "note:x",
            field_path: "title",
            value: "Changed",
            new_body: "Changed prose.",
            expected_revision: 1,
            to_parent: "unplaced",
            to_index: 0,
            type: "char",
            author: "muse",
          },
        });
        expect(denied.isError).toBe(true);
      }
      await sleep(1200);
      expect(snapshotRepo(work)).toEqual(before);
      expect(git(work, "status", "--porcelain")).toBe("");
    } finally {
      http.server.closeAllConnections();
      await http.close();
    }
  });
});
