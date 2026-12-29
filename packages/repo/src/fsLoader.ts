import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { VirtualFile } from "./types.js";

const IGNORED_DIRS = new Set([".git", "node_modules", "dist", "target"]);
const ALLOWED_EXTENSIONS = new Set([".md", ".json"]);

function hasAllowedExtension(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return ALLOWED_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

export function loadStoryFilesFromDisk(rootDir: string): VirtualFile[] {
  const files: VirtualFile[] = [];

  function walk(currentDir: string): void {
    const entries = readdirSync(currentDir);
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry)) continue;
      const fullPath = join(currentDir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile() && hasAllowedExtension(entry)) {
        const rel = relative(rootDir, fullPath).replace(/\\/g, "/");
        files.push({
          path: rel,
          content: readFileSync(fullPath, "utf8"),
        });
      }
    }
  }

  walk(rootDir);
  return files;
}
