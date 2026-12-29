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
}

const IGNORED_DIRS = new Set([".git", "node_modules", "dist", "target"]);
const ALLOWED_EXTS = new Set([".md", ".json"]);

function isAllowedFile(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return ALLOWED_EXTS.has(name.slice(dot).toLowerCase());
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
): Promise<void> {
  const current = relPrefix ? `${baseDir}/${relPrefix}` : baseDir;
  const entries = await readDir(current);
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      await readTauriDirRecursive(baseDir, rel, readDir, readTextFile, out);
    } else if (entry.isFile && isAllowedFile(entry.name)) {
      const content = await readTextFile(`${baseDir}/${rel}`);
      out.push({ path: rel, content });
    }
  }
}

export async function openFolderViaTauri(): Promise<LoadedFolder | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { readDir, readTextFile } = await import("@tauri-apps/plugin-fs");
  const selected = await open({ directory: true, multiple: false, title: "Open Story Repository" });
  if (!selected || typeof selected !== "string") return null;

  const files: VirtualFile[] = [];
  await readTauriDirRecursive(selected, "", readDir, readTextFile, files);
  const name = selected.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? selected;
  return { name, files, handle: { mode: "tauri", rootPath: selected } };
}

async function walkBrowserDir(
  dir: FsDirHandle,
  prefix: string,
  out: VirtualFile[],
): Promise<void> {
  for await (const [name, handle] of dir.entries()) {
    if (IGNORED_DIRS.has(name)) continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "directory") {
      await walkBrowserDir(handle, rel, out);
    } else if (isAllowedFile(name)) {
      const file = await handle.getFile();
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
    const files: VirtualFile[] = [];
    await walkBrowserDir(dir, "", files);
    return { name: dir.name, files, handle: { mode: "browser", dirHandle: dir } };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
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
    if (segments.some((seg) => IGNORED_DIRS.has(seg))) continue;
    if (!isAllowedFile(file.name)) continue;
    files.push({ path: rel, content: await file.text() });
  }
  return { name: rootName, files, handle: { mode: "readonly" } };
}
