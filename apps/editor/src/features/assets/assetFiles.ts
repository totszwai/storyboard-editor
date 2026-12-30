import type { FolderHandle } from "../../folderLoader.js";
import { isTauriRuntime } from "../../folderLoader.js";
import {
  fileNameOf,
  joinPath,
  normalizeFsPath,
  numberedFileName,
  relativeToFolder,
  sha256Hex,
} from "./assetPaths.js";

export interface PickedAssetFile {
  /** Absolute path of the picked file (forward slashes). */
  path: string;
  name: string;
}

export interface StoredAssetFile {
  /** Path relative to the story repo root, forward slashes. */
  path: string;
  sha256?: string;
  copied: boolean;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;

export function canUseAssetFiles(): boolean {
  return isTauriRuntime();
}

export function storyRootPath(handle: FolderHandle | null): string | null {
  return handle?.mode === "tauri" ? normalizeFsPath(handle.rootPath) : null;
}

export async function pickAssetFile(filters: FileFilter[], defaultPath?: string): Promise<PickedAssetFile | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ multiple: false, directory: false, title: "Choose File", filters, defaultPath });
  if (typeof selected !== "string") return null;
  const path = normalizeFsPath(selected);
  return { path, name: fileNameOf(path) };
}

interface FolderFile {
  name: string;
  bytes: Uint8Array;
}

/** Image files directly inside one repo folder; empty when the folder does not exist. */
async function readFolderImages(storyRoot: string, folder: string): Promise<FolderFile[]> {
  const { readDir, readFile } = await import("@tauri-apps/plugin-fs");
  let entries: { name: string; isFile: boolean }[];
  try {
    entries = await readDir(joinPath(storyRoot, folder));
  } catch {
    return [];
  }
  const images: FolderFile[] = [];
  for (const entry of entries) {
    if (entry.isFile && IMAGE_EXTENSIONS.test(entry.name)) {
      images.push({ name: entry.name, bytes: await readFile(joinPath(storyRoot, folder + "/" + entry.name)) });
    }
  }
  return images;
}

/** Repo-relative paths of the images in an entity's asset folder, sorted by name. */
export async function listEntityAssetImages(storyRoot: string, folder: string): Promise<string[]> {
  const { readDir } = await import("@tauri-apps/plugin-fs");
  try {
    const entries = await readDir(joinPath(storyRoot, folder));
    return entries
      .filter((entry) => entry.isFile && IMAGE_EXTENSIONS.test(entry.name))
      .map((entry) => folder + "/" + entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Stores the picked image in the entity's asset folder (repo-relative, e.g. assets/characters/kaelen-hagen)
 * under the conventional base name, and returns its repo-relative path and lowercase hex sha256.
 * A file already in that folder is referenced in place, and an identical file already there is reused.
 * Nothing is ever overwritten.
 */
export async function storeEntityAsset(
  picked: PickedAssetFile,
  storyRoot: string,
  folder: string,
  baseName: string,
): Promise<StoredAssetFile> {
  const { readFile, writeFile, exists, mkdir } = await import("@tauri-apps/plugin-fs");
  const bytes = await readFile(picked.path);
  const sha256 = await sha256Hex(bytes);

  const inside = relativeToFolder(picked.path, joinPath(storyRoot, folder));
  if (inside) return { path: folder + "/" + inside, sha256, copied: false };

  for (const existing of await readFolderImages(storyRoot, folder)) {
    if ((await sha256Hex(existing.bytes)) === sha256) {
      return { path: folder + "/" + existing.name, sha256, copied: false };
    }
  }

  const dot = picked.name.lastIndexOf(".");
  const extension = dot > 0 ? picked.name.slice(dot) : "";
  await mkdir(joinPath(storyRoot, folder), { recursive: true });
  for (let attempt = 1; attempt < 1000; attempt++) {
    const name = numberedFileName(baseName + extension, attempt);
    const targetPath = joinPath(storyRoot, folder + "/" + name);
    if (await exists(targetPath)) continue;
    await writeFile(targetPath, bytes);
    return { path: folder + "/" + name, sha256, copied: true };
  }
  throw new Error("Could not find a free file name in " + folder + ".");
}

/** Reads an asset's bytes by repo-relative path, or null when the file is missing. */
export async function readAssetBytes(storyRoot: string, relativePath: string): Promise<Uint8Array | null> {
  const { readFile, exists } = await import("@tauri-apps/plugin-fs");
  const fullPath = joinPath(storyRoot, relativePath);
  try {
    if (!(await exists(fullPath))) return null;
    return await readFile(fullPath);
  } catch {
    return null;
  }
}
