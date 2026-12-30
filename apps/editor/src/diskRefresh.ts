import type { VirtualFile } from "@storyboard-editor/repo";

export interface FileStamp {
  lastModified: number;
  size: number;
}

export type StampMap = Map<string, FileStamp>;

export interface DiskRefreshInput {
  files: VirtualFile[];
  savedFiles: VirtualFile[];
  dirtyPaths: ReadonlySet<string>;
  /** Stamp of each file as it was last loaded from or written to disk. */
  baseline: StampMap;
  conflicts: ReadonlySet<string>;
  /** Stamps of every relevant file currently on disk. */
  diskStamps: StampMap;
  /** Contents read from disk for new or changed files. */
  diskContents: ReadonlyMap<string, string>;
}

export interface DiskRefreshResult {
  files: VirtualFile[];
  savedFiles: VirtualFile[];
  baseline: StampMap;
  conflicts: Set<string>;
  applied: string[];
  removed: string[];
}

export function sameStamp(a: FileStamp | undefined, b: FileStamp | undefined): boolean {
  if (!a || !b) return a === b;
  return a.lastModified === b.lastModified && a.size === b.size;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "");
}

/**
 * Merges what is on disk into the editor's in-memory files.
 * Clean files take the disk version; files edited locally but also changed on disk become conflicts
 * and keep both versions untouched.
 */
export function mergeDiskChanges(input: DiskRefreshInput): DiskRefreshResult {
  const files = new Map(input.files.map((file) => [normalizePath(file.path), file]));
  const saved = new Map(input.savedFiles.map((file) => [normalizePath(file.path), file]));
  const dirty = new Set(Array.from(input.dirtyPaths, normalizePath));
  const baseline = new Map(input.baseline);
  const conflicts = new Set(input.conflicts);
  const applied: string[] = [];
  const removed: string[] = [];

  const paths = new Set([...input.diskStamps.keys(), ...baseline.keys()]);
  for (const path of paths) {
    const diskStamp = input.diskStamps.get(path);
    const baseStamp = baseline.get(path);
    const inMemory = files.get(path);

    if (!diskStamp) {
      // Never loaded from disk: a file created locally and not saved yet.
      if (!baseStamp) continue;
      if (dirty.has(path) && inMemory) {
        conflicts.add(path);
        continue;
      }
      files.delete(path);
      saved.delete(path);
      baseline.delete(path);
      conflicts.delete(path);
      removed.push(path);
      continue;
    }

    const diskContent = input.diskContents.get(path);
    if (diskContent === undefined) {
      // Not re-read: either unchanged, or changed but unreadable this round.
      // An unchanged file whose clean in-memory copy drifted from the saved disk version
      // (for example undo restoring a snapshot from before an external change) goes back to it.
      const savedFile = saved.get(path);
      if (inMemory && savedFile && !dirty.has(path) && inMemory.content !== savedFile.content) {
        files.set(path, { path: inMemory.path, content: savedFile.content });
        applied.push(path);
      }
      continue;
    }

    if (inMemory && inMemory.content === diskContent) {
      baseline.set(path, diskStamp);
      conflicts.delete(path);
      if (!saved.has(path)) saved.set(path, { path, content: diskContent });
      continue;
    }

    // A dirty file whose disk content still matches what was loaded has no external change.
    if (inMemory && dirty.has(path) && saved.get(path)?.content === diskContent) {
      baseline.set(path, diskStamp);
      conflicts.delete(path);
      continue;
    }

    if (dirty.has(path) && inMemory) {
      conflicts.add(path);
      continue;
    }

    const next = { path: inMemory?.path ?? path, content: diskContent };
    files.set(path, next);
    saved.set(path, next);
    baseline.set(path, diskStamp);
    conflicts.delete(path);
    applied.push(path);
  }

  // A clean file that is neither on disk nor in the baseline was deleted earlier and came back
  // through undo; drop it again so the structure matches disk.
  for (const path of Array.from(files.keys())) {
    if (input.diskStamps.has(path) || baseline.has(path) || dirty.has(path)) continue;
    files.delete(path);
    saved.delete(path);
    removed.push(path);
  }

  for (const path of Array.from(conflicts)) {
    if (!dirty.has(path)) conflicts.delete(path);
  }

  return {
    files: Array.from(files.values()),
    savedFiles: Array.from(saved.values()),
    baseline,
    conflicts,
    applied,
    removed,
  };
}

export interface ReloadConflictsResult {
  files: VirtualFile[];
  savedFiles: VirtualFile[];
  dirtyPaths: Set<string>;
  baseline: StampMap;
  conflicts: Set<string>;
}

/** Discards local edits to conflicted files and takes whatever is on disk now. */
export function reloadConflictsFromDisk(
  state: {
    files: VirtualFile[];
    savedFiles: VirtualFile[];
    dirtyPaths: ReadonlySet<string>;
    baseline: StampMap;
    conflicts: ReadonlySet<string>;
  },
  diskStamps: StampMap,
  diskContents: ReadonlyMap<string, string>,
): ReloadConflictsResult {
  const files = new Map(state.files.map((file) => [normalizePath(file.path), file]));
  const saved = new Map(state.savedFiles.map((file) => [normalizePath(file.path), file]));
  const dirtyPaths = new Set(state.dirtyPaths);
  const baseline = new Map(state.baseline);
  const conflicts = new Set(state.conflicts);

  for (const path of state.conflicts) {
    const diskStamp = diskStamps.get(path);
    const diskContent = diskContents.get(path);
    dirtyPaths.delete(path);
    conflicts.delete(path);
    if (!diskStamp || diskContent === undefined) {
      files.delete(path);
      saved.delete(path);
      baseline.delete(path);
      continue;
    }
    const next = { path: files.get(path)?.path ?? path, content: diskContent };
    files.set(path, next);
    saved.set(path, next);
    baseline.set(path, diskStamp);
  }

  return {
    files: Array.from(files.values()),
    savedFiles: Array.from(saved.values()),
    dirtyPaths,
    baseline,
    conflicts,
  };
}

/**
 * Returns dirty files whose on-disk version differs from the one the editor loaded,
 * so saving would overwrite someone else's change.
 */
export function findDiskOverwrites(
  dirtyPaths: ReadonlySet<string>,
  savedFiles: VirtualFile[],
  baseline: StampMap,
  diskStamps: StampMap,
  diskContents: ReadonlyMap<string, string>,
): string[] {
  const saved = new Map(savedFiles.map((file) => [normalizePath(file.path), file.content]));
  const overwrites: string[] = [];
  for (const rawPath of dirtyPaths) {
    const path = normalizePath(rawPath);
    const diskStamp = diskStamps.get(path);
    const baseStamp = baseline.get(path);
    if (!diskStamp) {
      if (baseStamp) overwrites.push(rawPath);
      continue;
    }
    if (sameStamp(diskStamp, baseStamp)) continue;
    const diskContent = diskContents.get(path);
    if (diskContent !== undefined && diskContent === saved.get(path)) continue;
    overwrites.push(rawPath);
  }
  return overwrites;
}

export function conflictMessage(count: number): string {
  return count === 1
    ? "1 file changed on disk while you were editing"
    : `${count} files changed on disk while you were editing`;
}
