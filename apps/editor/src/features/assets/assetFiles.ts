import type { FolderHandle } from "../../folderLoader.js";
import { isTauriRuntime } from "../../folderLoader.js";
import {
  fileNameOf,
  isSameOrInside,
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
  /** Path relative to the asset folder, forward slashes. */
  path: string;
  sha256: string;
  copied: boolean;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

export function canUseAssetFiles(): boolean {
  return isTauriRuntime();
}

export function storyRootPath(handle: FolderHandle | null): string | null {
  return handle?.mode === "tauri" ? normalizeFsPath(handle.rootPath) : null;
}

/** Key that identifies one story across sessions, so each story remembers its own asset folder. */
export function storySettingsKey(handle: FolderHandle | null, repoName: string): string {
  const root = storyRootPath(handle);
  if (!root) return repoName || "story-repo";
  return /^[A-Za-z]:\//.test(root) || root.startsWith("//") ? root.toLowerCase() : root;
}

const ASSET_FOLDER_PREFIX = "storyboard-editor:asset-folder:";

export function loadAssetFolder(storyKey: string): string | null {
  try {
    return window.localStorage.getItem(ASSET_FOLDER_PREFIX + storyKey);
  } catch {
    return null;
  }
}

export function saveAssetFolder(storyKey: string, folder: string): void {
  try {
    window.localStorage.setItem(ASSET_FOLDER_PREFIX + storyKey, normalizeFsPath(folder));
  } catch {
    // Storage can be unavailable; the folder then has to be picked again next time.
  }
}

export async function pickAssetFolder(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ directory: true, multiple: false, title: "Choose Asset Folder (outside the story repo)" });
  return typeof selected === "string" ? normalizeFsPath(selected) : null;
}

export async function pickAssetFile(filters: FileFilter[], defaultPath?: string): Promise<PickedAssetFile | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ multiple: false, directory: false, title: "Choose File", filters, defaultPath });
  if (typeof selected !== "string") return null;
  const path = normalizeFsPath(selected);
  return { path, name: fileNameOf(path) };
}

export function assetFolderProblem(folder: string, storyRoot: string | null): string | null {
  if (storyRoot && isSameOrInside(folder, storyRoot)) {
    return "The asset folder must be outside the story repository, which stays free of binary files.";
  }
  return null;
}

async function findFreeFileName(folder: string, fileName: string): Promise<string> {
  const { exists } = await import("@tauri-apps/plugin-fs");
  for (let attempt = 1; attempt < 1000; attempt++) {
    const candidate = numberedFileName(fileName, attempt);
    if (!(await exists(joinPath(folder, candidate)))) return candidate;
  }
  throw new Error("Could not find a free file name in the asset folder.");
}

/**
 * Makes sure the picked file lives in the asset folder, copying it in when needed without
 * overwriting anything, and returns its relative path and lowercase hex sha256.
 */
export async function storeAssetFile(picked: PickedAssetFile, assetFolder: string): Promise<StoredAssetFile> {
  const { readFile, writeFile, exists } = await import("@tauri-apps/plugin-fs");
  const bytes = await readFile(picked.path);
  const sha256 = await sha256Hex(bytes);
  const inside = relativeToFolder(picked.path, assetFolder);
  if (inside) return { path: inside, sha256, copied: false };

  const targetName = await findFreeFileName(assetFolder, picked.name);
  const targetPath = joinPath(assetFolder, targetName);
  if (await exists(targetPath)) throw new Error("The target file appeared while copying; try again.");
  await writeFile(targetPath, bytes);
  return { path: targetName, sha256, copied: true };
}

/** Reads an asset's bytes, or null when the file is missing. */
export async function readAssetBytes(assetFolder: string, relativePath: string): Promise<Uint8Array | null> {
  const { readFile, exists } = await import("@tauri-apps/plugin-fs");
  const fullPath = joinPath(assetFolder, relativePath);
  try {
    if (!(await exists(fullPath))) return null;
    return await readFile(fullPath);
  } catch {
    return null;
  }
}
