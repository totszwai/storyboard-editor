import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseMarkdownFrontmatter } from "@storyboard-editor/repo";
import type { EntityBaseline } from "@storyboard-editor/changes";

const execFileAsync = promisify(execFile);

function normalizeGitPath(relPath: string): string {
  return relPath.replace(/\\/g, "/").replace(/^\/+/, "");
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

export async function isGitRepo(repoRoot: string): Promise<boolean> {
  try {
    await execFileAsync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: repoRoot });
    return true;
  } catch {
    return false;
  }
}

/**
 * Walks recent git commits for a file to locate the state at `targetRevision`.
 * Falls back to the closest commit with revision <= targetRevision if exact match isn't found.
 */
export async function getEntityBaselineFromGit(
  repoRoot: string,
  relPath: string,
  targetRevision: number,
): Promise<EntityBaseline | undefined> {
  if (targetRevision <= 0) return undefined;
  const normalized = normalizeGitPath(relPath);

  try {
    const { stdout: logOut } = await execFileAsync(
      "git",
      ["log", "--format=%H", "-n", "50", "--", normalized],
      { cwd: repoRoot },
    );
    const commits = logOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => /^[0-9a-fA-F]{7,40}$/.test(s));

    let bestFallback: EntityBaseline | undefined;
    for (const sha of commits) {
      let fileContent: string;
      try {
        const { stdout } = await execFileAsync("git", ["show", `${sha}:${normalized}`], {
          cwd: repoRoot,
          maxBuffer: 10 * 1024 * 1024,
        });
        fileContent = stdout;
      } catch {
        continue;
      }

      const parsed = parseEntityContent(normalized, fileContent);
      if (!parsed) continue;

      if (parsed.revision === targetRevision) {
        return {
          revision: parsed.revision,
          data: parsed.data,
          body: parsed.body,
          source: "git",
        };
      }
      if (parsed.revision < targetRevision && (!bestFallback || parsed.revision > bestFallback.revision)) {
        bestFallback = {
          revision: parsed.revision,
          data: parsed.data,
          body: parsed.body,
          source: "git",
        };
      }
    }
    return bestFallback;
  } catch {
    return undefined;
  }
}
