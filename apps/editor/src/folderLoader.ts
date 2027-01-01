import type { VirtualFile } from "@storyboard-editor/repo";

export interface FsWritableFileStream {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

export interface FsFileHandle {
  name: string;
  kind: "file";
  getFile(): Promise<File>;
  createWritable?: () => Promise<FsWritableFileStream>;
}

export interface FsDirHandle {
  name: string;
  entries(): AsyncIterableIterator<[string, FsDirHandle | FsFileHandle]>;
  getDirectoryHandle?: (name: string, options?: { create?: boolean }) => Promise<FsDirHandle>;
  getFileHandle?: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
  removeEntry?: (name: string) => Promise<void>;
  kind: "directory";
}

export type FolderHandle =
  | { mode: "tauri"; rootPath: string }
  | { mode: "browser"; dirHandle: FsDirHandle }
  | { mode: "readonly" };

export interface LoadedFolder {
  name: string;
  files: VirtualFile[];
  handle: FolderHandle;
  /** Disk stamp of each loaded file, used to detect later external changes. */
  stamps?: StampMap;
}

export interface FileStamp {
  lastModified: number;
  size: number;
}

export type StampMap = Map<string, FileStamp>;

const IGNORED_DIRS = new Set([".git", "node_modules", "dist", "target"]);
const ALLOWED_EXTS = new Set([".md", ".json"]);

function isAllowedFile(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  if (!ALLOWED_EXTS.has(name.slice(dot).toLowerCase())) return false;
  // Editor swap files, backups and the writer's temporary files.
  return !(name.startsWith("~$") || name.startsWith(".#") || /(~|\.swp|\.tmp|\.tmp-[\w-]+)$/i.test(name));
}

function isIgnoredDir(name: string): boolean {
  return IGNORED_DIRS.has(name);
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function readTauriDirRecursive(
  baseDir: string,
  relPrefix: string,
  readDir: (path: string) => Promise<{ name: string; isDirectory: boolean; isFile: boolean }[]>,
  readTextFile: (path: string) => Promise<string>,
  out: VirtualFile[],
  stamps: StampMap,
): Promise<void> {
  const current = relPrefix ? `${baseDir}/${relPrefix}` : baseDir;
  const entries = await readDir(current);
  for (const entry of entries) {
    if (isIgnoredDir(entry.name)) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      await readTauriDirRecursive(baseDir, rel, readDir, readTextFile, out, stamps);
    } else if (entry.isFile && isAllowedFile(entry.name)) {
      stamps.set(rel, await statTauriFile(`${baseDir}/${rel}`));
      const content = await readTextFile(`${baseDir}/${rel}`);
      out.push({ path: rel, content });
    }
  }
}

async function statTauriFile(fullPath: string): Promise<FileStamp> {
  const { stat } = await import("@tauri-apps/plugin-fs");
  const info = await stat(fullPath);
  // Without an mtime every scan re-reads the file, which is slower but never misses a change.
  return { lastModified: info.mtime ? info.mtime.getTime() : Number.NaN, size: info.size };
}

/** Loads a Tauri folder by path. */
export async function loadFolderFromTauriPath(selected: string): Promise<LoadedFolder> {
  const { readDir, readTextFile } = await import("@tauri-apps/plugin-fs");
  const files: VirtualFile[] = [];
  const stamps: StampMap = new Map();
  await readTauriDirRecursive(selected, "", readDir, readTextFile, files, stamps);
  const name = selected.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? selected;
  return { name, files, handle: { mode: "tauri", rootPath: selected }, stamps };
}

export async function openFolderViaTauri(): Promise<LoadedFolder | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ directory: true, multiple: false, title: "Open Story Repository" });
  if (!selected || typeof selected !== "string") return null;

  return loadFolderFromTauriPath(selected);
}

async function walkBrowserDir(
  dir: FsDirHandle,
  prefix: string,
  out: VirtualFile[],
  stamps: StampMap,
): Promise<void> {
  for await (const [name, handle] of dir.entries()) {
    if (isIgnoredDir(name)) continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "directory") {
      await walkBrowserDir(handle, rel, out, stamps);
    } else if (isAllowedFile(name)) {
      const file = await handle.getFile();
      stamps.set(rel, { lastModified: file.lastModified, size: file.size });
      out.push({ path: rel, content: await file.text() });
    }
  }
}

export async function openFolderViaBrowserPicker(): Promise<LoadedFolder | null> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: "read" | "readwrite" }) => Promise<FsDirHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) return null;
  try {
    const dir = await picker({ mode: "readwrite" });
    return loadFolderFromBrowserHandle(dir);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

export async function loadFolderFromBrowserHandle(dir: FsDirHandle): Promise<LoadedFolder> {
  const files: VirtualFile[] = [];
  const stamps: StampMap = new Map();
  await walkBrowserDir(dir, "", files, stamps);
  return { name: dir.name, files, handle: { mode: "browser", dirHandle: dir }, stamps };
}

export async function loadFolderFromFileList(fileList: FileList): Promise<LoadedFolder | null> {
  const list = Array.from(fileList);
  if (list.length === 0) return null;
  const firstRel = (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || "";
  const rootName = firstRel.split("/")[0] || "story-repo";

  const files: VirtualFile[] = [];
  for (const file of list) {
    const relFull = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name)
      .replace(/\\/g, "/");
    const segments = relFull.split("/");
    const rel = segments.length > 1 ? segments.slice(1).join("/") : relFull;
    if (segments.some((seg) => isIgnoredDir(seg))) continue;
    if (!isAllowedFile(file.name)) continue;
    files.push({ path: rel, content: await file.text() });
  }
  return { name: rootName, files, handle: { mode: "readonly" } };
}

export interface DiskScan {
  stamps: StampMap;
  contents: Map<string, string>;
}

async function scanTauriDir(
  baseDir: string,
  relPrefix: string,
  shouldRead: (path: string, stamp: FileStamp) => boolean,
  scan: DiskScan,
): Promise<void> {
  const { readDir, readTextFile } = await import("@tauri-apps/plugin-fs");
  const current = relPrefix ? `${baseDir}/${relPrefix}` : baseDir;
  for (const entry of await readDir(current)) {
    if (isIgnoredDir(entry.name)) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      await scanTauriDir(baseDir, rel, shouldRead, scan);
    } else if (entry.isFile && isAllowedFile(entry.name)) {
      const fullPath = `${baseDir}/${rel}`;
      const stamp = await statTauriFile(fullPath);
      scan.stamps.set(rel, stamp);
      if (shouldRead(rel, stamp)) scan.contents.set(rel, await readTextFile(fullPath));
    }
  }
}

async function scanBrowserDir(
  dir: FsDirHandle,
  prefix: string,
  shouldRead: (path: string, stamp: FileStamp) => boolean,
  scan: DiskScan,
): Promise<void> {
  for await (const [name, handle] of dir.entries()) {
    if (isIgnoredDir(name)) continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "directory") {
      await scanBrowserDir(handle, rel, shouldRead, scan);
    } else if (isAllowedFile(name)) {
      const file = await handle.getFile();
      const stamp = { lastModified: file.lastModified, size: file.size };
      scan.stamps.set(rel, stamp);
      if (shouldRead(rel, stamp)) scan.contents.set(rel, await file.text());
    }
  }
}

/**
 * Lists stamps of the story's .md/.json files and reads only those shouldRead selects.
 * Returns null for read-only folders, which cannot be re-read.
 */
export async function scanFolder(
  handle: FolderHandle,
  shouldRead: (path: string, stamp: FileStamp) => boolean,
): Promise<DiskScan | null> {
  const scan: DiskScan = { stamps: new Map(), contents: new Map() };
  if (handle.mode === "tauri") {
    await scanTauriDir(handle.rootPath.replace(/[\\/]+$/, ""), "", shouldRead, scan);
    return scan;
  }
  if (handle.mode === "browser") {
    await scanBrowserDir(handle.dirHandle, "", shouldRead, scan);
    return scan;
  }
  return null;
}

function normalizeRelPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "");
}

async function readTauriFiles(
  rootPath: string,
  paths: string[],
  shouldRead: (path: string, stamp: FileStamp) => boolean,
  scan: DiskScan,
): Promise<void> {
  const { readTextFile } = await import("@tauri-apps/plugin-fs");
  const cleanRoot = rootPath.replace(/[\\/]+$/, "");
  await Promise.all(
    paths.map(async (path) => {
      try {
        const stamp = await statTauriFile(`${cleanRoot}/${path}`);
        scan.stamps.set(path, stamp);
        if (shouldRead(path, stamp)) {
          scan.contents.set(path, await readTextFile(`${cleanRoot}/${path}`));
        }
      } catch {
        // Missing file: leave it out of the scan, same as a full scan would.
      }
    }),
  );
}

async function readBrowserFiles(
  rootDir: FsDirHandle,
  paths: string[],
  shouldRead: (path: string, stamp: FileStamp) => boolean,
  scan: DiskScan,
): Promise<void> {
  await Promise.all(
    paths.map(async (path) => {
      try {
        let dir = rootDir;
        const segments = path.split("/").filter(Boolean);
        for (const segment of segments.slice(0, -1)) {
          if (!dir.getDirectoryHandle) return;
          dir = await dir.getDirectoryHandle(segment);
        }
        if (!dir.getFileHandle) return;
        const file = await (await dir.getFileHandle(segments[segments.length - 1])).getFile();
        const stamp = { lastModified: file.lastModified, size: file.size };
        scan.stamps.set(path, stamp);
        if (shouldRead(path, stamp)) scan.contents.set(path, await file.text());
      } catch {
        // Missing file: leave it out of the scan, same as a full scan would.
      }
    }),
  );
}

/**
 * Stamps (and, where shouldRead selects, contents) for only the named files,
 * instead of walking the whole folder. Missing files are absent from the scan.
 * Returns null for read-only folders, which cannot be re-read.
 */
export async function readFolderFiles(
  handle: FolderHandle,
  paths: Iterable<string>,
  shouldRead: (path: string, stamp: FileStamp) => boolean = () => true,
): Promise<DiskScan | null> {
  const uniquePaths = Array.from(new Set(Array.from(paths, normalizeRelPath))).filter(Boolean);
  const scan: DiskScan = { stamps: new Map(), contents: new Map() };
  if (handle.mode === "tauri") {
    await readTauriFiles(handle.rootPath, uniquePaths, shouldRead, scan);
    return scan;
  }
  if (handle.mode === "browser") {
    await readBrowserFiles(handle.dirHandle, uniquePaths, shouldRead, scan);
    return scan;
  }
  return null;
}
