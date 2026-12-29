import { parseMarkdownFrontmatter } from "./frontmatter.js";
import { normalizeRepoPath } from "./indexer.js";
import type { StoryEntity, StoryIndex } from "./types.js";

export interface NarrationCastVoice {
  char: string;
  voice: string;
}

export interface SceneNarration {
  narratorVoice?: string;
  castVoices: NarrationCastVoice[];
  notes?: string;
}

export interface ResolvedProse {
  sourcePath: string;
  prose: string;
  missing: boolean;
  narration?: SceneNarration;
}

function resolveRelativePath(baseDir: string, relativePath: string): string {
  const combined = baseDir ? `${baseDir}/${relativePath}` : relativePath;
  const parts = combined.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

export function resolveProseFilePath(scenePath: string, proseFile: string, index: StoryIndex): string | null {
  const normalized = normalizeRepoPath(proseFile);
  if (index.files.has(normalized)) return normalized;

  const slash = scenePath.lastIndexOf("/");
  const sceneDir = slash >= 0 ? scenePath.slice(0, slash) : "";
  const relative = resolveRelativePath(sceneDir, normalized);
  if (index.files.has(relative)) return relative;

  return null;
}

function extractNarration(data: Record<string, unknown>): SceneNarration | undefined {
  const raw = data.narration;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const castVoices: NarrationCastVoice[] = [];
  if (Array.isArray(obj.cast_voices)) {
    for (const item of obj.cast_voices) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.char === "string" && typeof entry.voice === "string") {
        castVoices.push({ char: entry.char, voice: entry.voice });
      }
    }
  }
  return {
    ...(typeof obj.narrator_voice === "string" ? { narratorVoice: obj.narrator_voice } : {}),
    castVoices,
    ...(typeof obj.notes === "string" ? { notes: obj.notes } : {}),
  };
}

export function resolveSceneProse(scene: StoryEntity, index: StoryIndex): ResolvedProse {
  const narration = extractNarration(scene.data);
  const proseFile = typeof scene.data.prose_file === "string" ? scene.data.prose_file.trim() : "";

  if (!proseFile) {
    return {
      sourcePath: scene.path,
      prose: scene.body,
      missing: false,
      ...(narration ? { narration } : {}),
    };
  }

  const resolvedPath = resolveProseFilePath(scene.path, proseFile, index);
  if (!resolvedPath) {
    return {
      sourcePath: proseFile,
      prose: "",
      missing: true,
      ...(narration ? { narration } : {}),
    };
  }

  if (resolvedPath === scene.path) {
    return {
      sourcePath: scene.path,
      prose: scene.body,
      missing: false,
      ...(narration ? { narration } : {}),
    };
  }

  const target = index.files.get(resolvedPath)!;
  const parsed = parseMarkdownFrontmatter(target.content);
  return {
    sourcePath: resolvedPath,
    prose: parsed.hasFrontmatter ? parsed.body : target.content,
    missing: false,
    ...(narration ? { narration } : {}),
  };
}
