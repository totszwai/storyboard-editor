import { useCallback, useEffect, useRef, useState } from "react";
import type { VirtualFile } from "@storyboard-editor/repo";
import { readFolderFiles, scanFolder, type FolderHandle, type StampMap } from "./folderLoader.js";
import {
  findDiskOverwrites,
  mergeDiskChanges,
  reloadConflictsFromDisk,
  sameStamp,
} from "./diskRefresh.js";

export const DISK_POLL_INTERVAL_MS = 3000;

interface EditorFilesState {
  files: VirtualFile[] | null;
  savedFiles: VirtualFile[];
  dirtyPaths: Set<string>;
  folderHandle: FolderHandle | null;
}

interface UseDiskRefreshOptions {
  state: EditorFilesState;
  setFiles: (files: VirtualFile[]) => void;
  setSavedFiles: (files: VirtualFile[]) => void;
  setDirtyPaths: (paths: Set<string>) => void;
  setStatusMessage: (message: string | null) => void;
}

/**
 * Watches the open story folder for changes made outside the editor (agents writing over SMB)
 * and merges them into the in-memory files without touching unsaved local edits.
 */
export function useDiskRefresh({
  state,
  setFiles,
  setSavedFiles,
  setDirtyPaths,
  setStatusMessage,
}: UseDiskRefreshOptions) {
  const stateRef = useRef(state);
  stateRef.current = state;
  const baselineRef = useRef<StampMap>(new Map());
  const conflictsRef = useRef<Set<string>>(new Set());
  const [conflicts, setConflictsState] = useState<Set<string>>(() => new Set());
  const [keptConflicts, setKeptConflicts] = useState(false);
  const runningRef = useRef<Promise<void> | null>(null);
  const rerunForcedRef = useRef<boolean | null>(null);

  const setConflicts = useCallback((next: Set<string>) => {
    const previous = conflictsRef.current;
    const changed = next.size !== previous.size || Array.from(next).some((path) => !previous.has(path));
    conflictsRef.current = next;
    if (changed) {
      setConflictsState(next);
      if (next.size > 0) setKeptConflicts(false);
    }
  }, []);

  const resetBaseline = useCallback(
    (stamps: StampMap | undefined) => {
      baselineRef.current = new Map(stamps ?? []);
      setConflicts(new Set());
    },
    [setConflicts],
  );

  const runRefresh = useCallback(
    async (force: boolean) => {
      const handle = stateRef.current.folderHandle;
      if (!handle || handle.mode === "readonly" || !stateRef.current.files) return;
      const baselineAtStart = baselineRef.current;
      const scan = await scanFolder(handle, (path, stamp) => {
        if (force || Number.isNaN(stamp.lastModified)) return true;
        const base = baselineAtStart.get(path);
        return !base || !sameStamp(base, stamp);
      });
      if (!scan || stateRef.current.folderHandle !== handle || !stateRef.current.files) return;
      // A save or another write during the scan makes this snapshot stale; the next poll catches up.
      if (baselineRef.current !== baselineAtStart) return;

      const latest = stateRef.current;
      const result = mergeDiskChanges({
        files: latest.files ?? [],
        savedFiles: latest.savedFiles,
        dirtyPaths: latest.dirtyPaths,
        baseline: baselineRef.current,
        conflicts: conflictsRef.current,
        diskStamps: scan.stamps,
        diskContents: scan.contents,
      });
      baselineRef.current = result.baseline;
      if (result.applied.length > 0 || result.removed.length > 0) {
        setFiles(result.files);
        setSavedFiles(result.savedFiles);
        const count = result.applied.length + result.removed.length;
        setStatusMessage("Updated " + count + " file(s) from disk.");
      }
      setConflicts(result.conflicts);
    },
    [setConflicts, setFiles, setSavedFiles, setStatusMessage],
  );

  const refreshFromDisk = useCallback(
    async (force = false) => {
      if (runningRef.current) {
        rerunForcedRef.current = Boolean(rerunForcedRef.current) || force;
        return runningRef.current;
      }
      const run = (async () => {
        try {
          await runRefresh(force);
        } catch {
          // Folder briefly unavailable (for example an SMB hiccup); the next poll retries.
        } finally {
          runningRef.current = null;
        }
        const rerun = rerunForcedRef.current;
        rerunForcedRef.current = null;
        if (rerun !== null) await refreshFromDisk(rerun);
      })();
      runningRef.current = run;
      return run;
    },
    [runRefresh],
  );

  const folderHandle = state.folderHandle;
  useEffect(() => {
    if (!folderHandle || folderHandle.mode === "readonly") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshFromDisk(false);
    }, DISK_POLL_INTERVAL_MS);
    const onFocus = () => void refreshFromDisk(false);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refreshFromDisk(false);
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [folderHandle, refreshFromDisk]);

  /** Call before writing files so an in-flight scan cannot re-apply an older disk version. */
  const noteWriteStarted = useCallback(() => {
    baselineRef.current = new Map(baselineRef.current);
  }, []);

  /** Records the disk stamps of files the editor just wrote as their new baseline. */
  const noteFilesWritten = useCallback(async (paths: string[]) => {
    const handle = stateRef.current.folderHandle;
    if (!handle || handle.mode === "readonly" || paths.length === 0) return;
    const wanted = new Set(paths.map((path) => path.replace(/\\/g, "/")));
    try {
      // Stat only the written files instead of walking the whole folder.
      const written = await readFolderFiles(handle, wanted, false);
      if (!written) return;
      const next = new Map(baselineRef.current);
      for (const path of wanted) {
        const stamp = written.get(path)?.stamp;
        if (stamp) next.set(path, stamp);
        else next.delete(path);
      }
      baselineRef.current = next;
      const remaining = new Set(Array.from(conflictsRef.current).filter((path) => !wanted.has(path)));
      setConflicts(remaining);
    } catch {
      // Leave the baseline as is; the next poll compares against it.
    }
  }, [setConflicts]);

  /** Returns dirty files that changed on disk since the editor loaded them. */
  const findSaveOverwrites = useCallback(async (dirtyPaths: Set<string>): Promise<string[]> => {
    const handle = stateRef.current.folderHandle;
    if (!handle || handle.mode === "readonly") return [];
    // Only dirty files can be overwritten, so read just those instead of the whole folder.
    const diskFiles = await readFolderFiles(handle, dirtyPaths);
    if (!diskFiles) return [];
    const stamps: StampMap = new Map();
    const contents = new Map<string, string>();
    for (const [path, file] of diskFiles) {
      stamps.set(path, file.stamp);
      contents.set(path, file.content);
    }
    return findDiskOverwrites(dirtyPaths, stateRef.current.savedFiles, baselineRef.current, stamps, contents);
  }, []);

  /** Reads one file straight from disk, or null when it does not exist. */
  const readDiskFile = useCallback(async (path: string): Promise<string | null> => {
    const handle = stateRef.current.folderHandle;
    if (!handle || handle.mode === "readonly") return null;
    const diskFiles = await readFolderFiles(handle, [path]);
    return diskFiles?.get(path.replace(/\\/g, "/").replace(/^\/+/, ""))?.content ?? null;
  }, []);

  const reloadConflicts = useCallback(async () => {
    const handle = stateRef.current.folderHandle;
    if (!handle || conflictsRef.current.size === 0) return;
    const scan = await scanFolder(handle, () => true);
    if (!scan || !stateRef.current.files) return;
    const latest = stateRef.current;
    const result = reloadConflictsFromDisk(
      {
        files: latest.files ?? [],
        savedFiles: latest.savedFiles,
        dirtyPaths: latest.dirtyPaths,
        baseline: baselineRef.current,
        conflicts: conflictsRef.current,
      },
      scan.stamps,
      scan.contents,
    );
    baselineRef.current = result.baseline;
    setFiles(result.files);
    setSavedFiles(result.savedFiles);
    setDirtyPaths(result.dirtyPaths);
    setConflicts(result.conflicts);
    setStatusMessage("Reloaded changed files from disk.");
  }, [setConflicts, setDirtyPaths, setFiles, setSavedFiles, setStatusMessage]);

  const keepMine = useCallback(() => setKeptConflicts(true), []);

  return {
    conflicts,
    showConflictBanner: conflicts.size > 0 && !keptConflicts,
    resetBaseline,
    refreshFromDisk,
    noteWriteStarted,
    noteFilesWritten,
    findSaveOverwrites,
    readDiskFile,
    reloadConflicts,
    keepMine,
  };
}
