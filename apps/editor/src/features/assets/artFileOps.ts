import {
  fileNameOf,
  joinPath,
  numberedFileName,
  relativeToFolder,
  sha256Hex,
} from "./assetPaths.js";
import type { PickedAssetFile, StoredAssetFile } from "./assetFiles.js";

export interface SlotWriteResult {
  /** Repo-relative path of the slot's current image. */
  path: string;
  /** Repo-relative path the previous image was archived to, when replaced. */
  archivedPath?: string;
  /** True when the picked image is identical to the slot's current image. */
  unchanged: boolean;
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;

function splitName(fileName: string): { stem: string; extension: string } {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? { stem: fileName.slice(0, dot), extension: fileName.slice(dot) } : { stem: fileName, extension: "" };
}

function folderOf(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/");
  return normalized.slice(0, normalized.lastIndexOf("/"));
}

/** Local time as YYYYMMDDHHmmss. */
export function archiveTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    String(date.getFullYear()) +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

/** File name of a repo-relative path when it lies directly in the folder, else null. */
function linkedFileInFolder(currentPath: string, folder: string): string | null {
  const normalized = currentPath.replace(/\\/g, "/").replace(/^\.?\/+/, "");
  const prefix = folder.toLowerCase() + "/";
  if (!normalized.toLowerCase().startsWith(prefix)) return null;
  const name = normalized.slice(prefix.length);
  return name && !name.includes("/") ? name : null;
}

async function listFolderNames(storyRoot: string, folder: string): Promise<string[]> {
  const { readDir } = await import("@tauri-apps/plugin-fs");
  try {
    return (await readDir(joinPath(storyRoot, folder))).filter((entry) => entry.isFile).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** Files in the folder named <base>.<ext>, whatever the extension (case-insensitive). */
async function findSlotFiles(storyRoot: string, folder: string, baseName: string): Promise<string[]> {
  const base = baseName.toLowerCase();
  return (await listFolderNames(storyRoot, folder)).filter(
    (name) => IMAGE_EXTENSIONS.test(name) && splitName(name).stem.toLowerCase() === base,
  );
}

/** Renames a file to its timestamped archive name without overwriting anything; returns the archive's repo-relative path. */
async function archiveFile(storyRoot: string, folder: string, fileName: string): Promise<string> {
  const { rename, exists } = await import("@tauri-apps/plugin-fs");
  const { stem, extension } = splitName(fileName);
  const timestamp = archiveTimestamp(new Date());
  for (let attempt = 1; attempt < 1000; attempt++) {
    const archiveName = numberedFileName(stem + "-" + timestamp + extension, attempt);
    const archivePath = joinPath(storyRoot, folder + "/" + archiveName);
    if (await exists(archivePath)) continue;
    await rename(joinPath(storyRoot, folder + "/" + fileName), archivePath);
    return folder + "/" + archiveName;
  }
  throw new Error("Could not find a free archive name in " + folder + ".");
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

/**
 * Writes the picked image as <baseName>.<ext> in the entity's asset folder.
 * Existing <baseName>.* files (any extension) are first renamed to <baseName>-YYYYMMDDHHmmss.<ext>,
 * and restored if writing the new file fails. Picking the identical image changes nothing.
 */
export async function writeSlotImage(
  picked: PickedAssetFile,
  storyRoot: string,
  folder: string,
  baseName: string,
  currentPath?: string,
): Promise<SlotWriteResult> {
  const { readFile, writeFile, mkdir, rename, remove, exists } = await import("@tauri-apps/plugin-fs");
  const bytes = await readFile(picked.path);
  const existing = await findSlotFiles(storyRoot, folder, baseName);
  // The linked image may carry a non-conventional name; it belongs to the slot too.
  const linkedName = currentPath ? linkedFileInFolder(currentPath, folder) : null;
  if (linkedName && !existing.includes(linkedName) && (await exists(joinPath(storyRoot, folder + "/" + linkedName)))) {
    existing.push(linkedName);
  }

  for (const name of existing) {
    if (sameBytes(await readFile(joinPath(storyRoot, folder + "/" + name)), bytes)) {
      return { path: folder + "/" + name, unchanged: true };
    }
  }

  const archived: { original: string; archive: string }[] = [];
  for (const name of existing) {
    archived.push({ original: name, archive: await archiveFile(storyRoot, folder, name) });
  }

  const extension = splitName(picked.name).extension.toLowerCase();
  const targetName = baseName + extension;
  const targetPath = joinPath(storyRoot, folder + "/" + targetName);
  let created = false;
  try {
    await mkdir(joinPath(storyRoot, folder), { recursive: true });
    if (await exists(targetPath)) throw new Error(targetName + " already exists.");
    created = true;
    await writeFile(targetPath, bytes);
  } catch (error) {
    if (created && (await exists(targetPath).catch(() => false))) await remove(targetPath).catch(() => undefined);
    for (const item of archived) {
      await rename(joinPath(storyRoot, item.archive), joinPath(storyRoot, folder + "/" + item.original)).catch(
        () => undefined,
      );
    }
    throw error;
  }
  return { path: folder + "/" + targetName, archivedPath: archived[0]?.archive, unchanged: false };
}

/** Archives one image so it no longer shows in its slot; returns the archive path, or null when the file is missing. */
export async function archiveSlotImage(storyRoot: string, relativePath: string): Promise<string | null> {
  const { exists } = await import("@tauri-apps/plugin-fs");
  const normalized = relativePath.replace(/\\/g, "/");
  if (!(await exists(joinPath(storyRoot, normalized)))) return null;
  return archiveFile(storyRoot, folderOf(normalized), fileNameOf(normalized));
}

/** "Night Market (2).PNG" -> "concept-night-market-2"; keeps an existing concept- prefix. */
export function conceptBaseName(originalName: string): string {
  const slug = splitName(fileNameOf(originalName))
    .stem.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug === "concept" || slug.startsWith("concept-")) return slug;
  return "concept-" + (slug || "image");
}

/**
 * Stores a concept image as concept-<slug of original name>.<ext>, numbering on collision.
 * A file already directly in the folder is referenced in place, and an identical file already there is reused.
 */
export async function storeConceptImage(
  picked: PickedAssetFile,
  storyRoot: string,
  folder: string,
): Promise<StoredAssetFile> {
  const { readFile, writeFile, exists, mkdir } = await import("@tauri-apps/plugin-fs");
  const bytes = await readFile(picked.path);

  const inside = relativeToFolder(picked.path, joinPath(storyRoot, folder));
  if (inside && !inside.includes("/")) return { path: folder + "/" + inside, copied: false };

  const hash = await sha256Hex(bytes);
  for (const name of await listFolderNames(storyRoot, folder)) {
    if (!IMAGE_EXTENSIONS.test(name) || /-\d{14}(-\d+)?$/.test(splitName(name).stem)) continue;
    if ((await sha256Hex(await readFile(joinPath(storyRoot, folder + "/" + name)))) === hash) {
      return { path: folder + "/" + name, copied: false };
    }
  }

  const extension = splitName(picked.name).extension.toLowerCase();
  const baseName = conceptBaseName(picked.name);
  await mkdir(joinPath(storyRoot, folder), { recursive: true });
  for (let attempt = 1; attempt < 1000; attempt++) {
    const name = numberedFileName(baseName + extension, attempt);
    const targetPath = joinPath(storyRoot, folder + "/" + name);
    if (await exists(targetPath)) continue;
    await writeFile(targetPath, bytes);
    return { path: folder + "/" + name, copied: true };
  }
  throw new Error("Could not find a free file name in " + folder + ".");
}

/** Deletes one image file from the story folder; does nothing when it is already missing. */
export async function deleteAssetFile(storyRoot: string, relativePath: string): Promise<void> {
  const { exists, remove } = await import("@tauri-apps/plugin-fs");
  const fullPath = joinPath(storyRoot, relativePath);
  if (await exists(fullPath)) await remove(fullPath);
}
