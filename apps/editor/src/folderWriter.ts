import type { VirtualFile } from "@storyboard-editor/repo";
import type { FolderHandle, FsDirHandle } from "./folderLoader.js";

function dirname(relPath: string): string {
  const slash = relPath.lastIndexOf("/");
  return slash >= 0 ? relPath.slice(0, slash) : "";
}

async function writeViaTauri(rootPath: string, files: VirtualFile[]): Promise<void> {
  const { exists, mkdir, remove, rename, writeTextFile } = await import("@tauri-apps/plugin-fs");
  const cleanRoot = rootPath.replace(/[\\/]+$/, "");
  const normalized = files.map((file) => ({
    content: file.content,
    relPath: file.path.replace(/\\/g, "/").replace(/^\/+/, ""),
  }));

  // Create each needed directory once, then write files in parallel.
  const dirs = Array.from(new Set(normalized.map((file) => dirname(file.relPath)).filter(Boolean)));
  await Promise.all(
    dirs.map(async (dir) => {
      const fullDir = `${cleanRoot}/${dir}`;
      if (!(await exists(fullDir))) await mkdir(fullDir, { recursive: true });
    }),
  );

  await Promise.all(
    normalized.map(async (file) => {
      const targetPath = `${cleanRoot}/${file.relPath}`;
      const tempPath = `${targetPath}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        await writeTextFile(tempPath, file.content);
        await rename(tempPath, targetPath);
      } catch {
        // On Windows, rename over an existing file can fail depending on FS semantics; fall back cleanly.
        try {
          if (await exists(tempPath)) await remove(tempPath);
        } catch {
          // ignore cleanup error
        }
        await writeTextFile(targetPath, file.content);
      }
    }),
  );
}

async function writeViaBrowser(rootDir: FsDirHandle, files: VirtualFile[]): Promise<void> {
  await Promise.all(files.map(async (file) => {
    const segments = file.path.replace(/\\/g, "/").split("/").filter(Boolean);
    if (segments.length === 0) return;

    let currentDir = rootDir;
    for (let i = 0; i < segments.length - 1; i++) {
      if (!currentDir.getDirectoryHandle) {
        throw new Error("Browser directory handle does not support writing");
      }
      currentDir = await currentDir.getDirectoryHandle(segments[i], { create: true });
    }

    const fileName = segments[segments.length - 1];
    if (!currentDir.getFileHandle) {
      throw new Error("Browser directory handle does not support writing files");
    }
    const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
    if (!fileHandle.createWritable) {
      throw new Error("File System Access API createWritable() is unavailable");
    }
    const writable = await fileHandle.createWritable();
    await writable.write(file.content);
    await writable.close();
  }));
}

export async function writeFilesToFolder(
  handle: FolderHandle,
  files: VirtualFile[],
): Promise<void> {
  if (files.length === 0) return;
  if (handle.mode === "tauri") {
    await writeViaTauri(handle.rootPath, files);
    return;
  }
  if (handle.mode === "browser") {
    await writeViaBrowser(handle.dirHandle, files);
    return;
  }
  throw new Error(
    "This folder was opened in read-only fallback mode. Open with Chrome/Edge directory picker or the desktop app to save.",
  );
}

/** Deletes one file from the opened folder. */
export async function deleteFileFromFolder(handle: FolderHandle, relPath: string): Promise<void> {
  const segments = relPath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (handle.mode === "tauri") {
    const { exists, remove } = await import("@tauri-apps/plugin-fs");
    const target = `${handle.rootPath.replace(/[\\/]+$/, "")}/${segments.join("/")}`;
    if (await exists(target)) await remove(target);
    return;
  }
  if (handle.mode === "browser") {
    let dir = handle.dirHandle;
    for (const segment of segments.slice(0, -1)) {
      if (!dir.getDirectoryHandle) throw new Error("Browser directory handle does not support deleting");
      dir = await dir.getDirectoryHandle(segment);
    }
    if (!dir.removeEntry) throw new Error("This browser cannot delete files; use the desktop app.");
    await dir.removeEntry(segments[segments.length - 1]);
    return;
  }
  throw new Error("This folder was opened in read-only fallback mode.");
}
