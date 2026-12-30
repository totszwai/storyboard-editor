import { parseMarkdownFrontmatter } from "@storyboard-editor/repo";
import type { EntityBaseline } from "@storyboard-editor/changes";
import { isTauriRuntime } from "./folderLoader.js";

function normalizeGitPath(relPath: string): string {
  return relPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

export interface GitRepoCheck {
  ok: boolean;
  /** Short reason git is unavailable, empty when ok. */
  reason: string;
}

/**
 * Repos on network shares (e.g. a NAS share owned by another user) trip git's "dubious ownership"
 * check. Trust only the opened folder, for this one git process.
 */
export function gitSafeDirectoryEnv(rootPath: string): Record<string, string> {
  const forward = rootPath.replace(/\\/g, "/");
  // "*" covers git's normalized forms of the path (UNC shares, symlinks).
  const paths = Array.from(new Set([rootPath, forward, "*"]));
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(paths.length) };
  paths.forEach((path, index) => {
    env[`GIT_CONFIG_KEY_${index}`] = "safe.directory";
    env[`GIT_CONFIG_VALUE_${index}`] = path;
  });
  return env;
}

export function gitSpawnOptions(rootPath: string): { cwd: string; env: Record<string, string> } {
  return { cwd: rootPath, env: gitSafeDirectoryEnv(rootPath) };
}

function compactGitError(stderr: string, code: number | null): string {
  const line = stderr
    .split(/\r?\n/)
    .map((text) => text.trim())
    .find((text) => text && !text.startsWith("hint:"));
  return (line ?? `git exited with code ${code ?? "unknown"}`).slice(0, 200);
}

export async function checkGitRepo(rootPath: string): Promise<GitRepoCheck> {
  if (!isTauriRuntime() || !rootPath) return { ok: false, reason: "Git is only available in the desktop app." };
  try {
    const { Command } = await import("@tauri-apps/plugin-shell");
    const result = await Command.create("git-status", ["status", "--porcelain"], gitSpawnOptions(rootPath)).execute();
    if (result.code === 0) return { ok: true, reason: "" };
    return { ok: false, reason: compactGitError(result.stderr, result.code) };
  } catch (err) {
    return { ok: false, reason: (err instanceof Error ? err.message : String(err)).slice(0, 200) };
  }
}

export async function isGitRepoAvailable(rootPath: string): Promise<boolean> {
  return (await checkGitRepo(rootPath)).ok;
}

export async function getGitChangedPaths(rootPath: string): Promise<string[]> {
  if (!isTauriRuntime() || !rootPath) return [];
  try {
    const { Command } = await import("@tauri-apps/plugin-shell");
    const result = await Command.create("git-status", ["status", "--porcelain"], gitSpawnOptions(rootPath)).execute();
    if (result.code !== 0) return [];
    const paths: string[] = [];
    for (const line of result.stdout.split(/\r?\n/)) {
      if (line.length < 4) continue;
      let raw = line.slice(3).trim();
      const arrowIdx = raw.indexOf(" -> ");
      if (arrowIdx >= 0) raw = raw.slice(arrowIdx + 4);
      if (raw.startsWith('"') && raw.endsWith('"')) {
        raw = raw.slice(1, -1);
      }
      if (raw) paths.push(normalizeGitPath(raw));
    }
    return paths;
  } catch {
    return [];
  }
}

function parseEntityContent(
  relPath: string,
  content: string,
): { data: Record<string, unknown>; body: string; revision: number } | null {
  if (relPath.toLowerCase().endsWith(".json")) {
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        const rev = typeof obj.revision === "number" ? obj.revision : 1;
        return { data: obj, body: "", revision: rev };
      }
    } catch {
      return null;
    }
    return null;
  }

  const parsed = parseMarkdownFrontmatter(content);
  if (!parsed.hasFrontmatter || parsed.error || !parsed.data) return null;
  const rev = typeof parsed.data.revision === "number" ? parsed.data.revision : 1;
  return { data: parsed.data, body: parsed.body, revision: rev };
}

/**
 * Walks recent git commits for a file to locate the state at `targetRevision`.
 * Falls back to the closest commit with revision <= targetRevision if exact match isn't found.
 */
export async function getEntityBaselineFromGit(
  rootPath: string,
  relPath: string,
  targetRevision: number,
): Promise<EntityBaseline | undefined> {
  if (!isTauriRuntime() || !rootPath || targetRevision <= 0) return undefined;
  const normalized = normalizeGitPath(relPath);

  try {
    const { Command } = await import("@tauri-apps/plugin-shell");
    const logRes = await Command.create(
      "git-log",
      ["log", "--format=%H", "-n", "50", "--", normalized],
      gitSpawnOptions(rootPath),
    ).execute();

    if (logRes.code !== 0) return undefined;
    const commits = logRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => /^[0-9a-fA-F]{7,40}$/.test(s));

    let bestFallback: EntityBaseline | undefined;

    for (const sha of commits) {
      const showRes = await Command.create("git-show", ["show", `${sha}:${normalized}`], gitSpawnOptions(rootPath)).execute();
      if (showRes.code !== 0) continue;

      const parsed = parseEntityContent(normalized, showRes.stdout);
      if (!parsed) continue;

      if (parsed.revision === targetRevision) {
        return {
          data: parsed.data,
          body: parsed.body,
          revision: parsed.revision,
          source: "git",
        };
      }
      if (parsed.revision < targetRevision && (!bestFallback || parsed.revision > bestFallback.revision)) {
        bestFallback = {
          data: parsed.data,
          body: parsed.body,
          revision: parsed.revision,
          source: "git",
        };
      }
    }

    return bestFallback;
  } catch {
    return undefined;
  }
}

export interface GitCommitResult {
  ok: boolean;
  output: string;
}

/**
 * Stages changed story files plus .story-editor/ and creates a local commit.
 * Never pushes automatically.
 */
export async function commitStoryRepoChanges(
  rootPath: string,
  message: string,
  extraPaths: string[] = [],
): Promise<GitCommitResult> {
  if (!isTauriRuntime()) {
    return { ok: false, output: "Git commit is only available in desktop mode." };
  }
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return { ok: false, output: "Commit message cannot be empty." };
  }

  try {
    const { Command } = await import("@tauri-apps/plugin-shell");
    const changed = await getGitChangedPaths(rootPath);
    const toStage = new Set<string>();

    for (const path of [...changed, ...extraPaths]) {
      const norm = normalizeGitPath(path);
      if (norm) toStage.add(norm);
    }
    toStage.add(".story-editor");
    toStage.add(".notes");

    for (const path of toStage) {
      const addRes = await Command.create("git-add", ["add", "--", path], gitSpawnOptions(rootPath)).execute();
      // Ignore pathspec miss for .story-editor or .notes if folder does not exist yet
      if (addRes.code !== 0 && path !== ".story-editor" && path !== ".notes") {
        return {
          ok: false,
          output: addRes.stderr.trim() || addRes.stdout.trim() || `git add failed for ${path}`,
        };
      }
    }

    const commitRes = await Command.create("git-commit", ["commit", "-m", trimmedMessage], gitSpawnOptions(rootPath)).execute();

    const combined = [commitRes.stdout.trim(), commitRes.stderr.trim()].filter(Boolean).join("\n");
    return {
      ok: commitRes.code === 0,
      output: combined || (commitRes.code === 0 ? "Committed." : "git commit failed."),
    };
  } catch (err) {
    return {
      ok: false,
      output: err instanceof Error ? err.message : String(err),
    };
  }
}
