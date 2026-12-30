/** Media-agnostic path helpers for the external asset folder. All stored paths use forward slashes. */

export function toForwardSlashes(path: string): string {
  return path.replace(/\\/g, "/");
}

/** Forward slashes, collapsed separators (keeping a UNC leading //), no trailing slash. */
export function normalizeFsPath(path: string): string {
  let normalized = toForwardSlashes(path.trim());
  const isUnc = normalized.startsWith("//");
  normalized = normalized.replace(/\/{2,}/g, "/");
  if (isUnc) normalized = "/" + normalized;
  while (normalized.length > 1 && normalized.endsWith("/") && !/^[A-Za-z]:\/$/.test(normalized)) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function isWindowsStylePath(path: string): boolean {
  return /^[A-Za-z]:\//.test(path) || path.startsWith("//");
}

function comparablePath(path: string): string {
  const normalized = normalizeFsPath(path);
  return isWindowsStylePath(normalized) ? normalized.toLowerCase() : normalized;
}

/** True when child is parent itself or lies below it. Windows and UNC paths compare case-insensitively. */
export function isSameOrInside(child: string, parent: string): boolean {
  const childPath = comparablePath(child);
  const parentPath = comparablePath(parent);
  if (!parentPath) return false;
  if (childPath === parentPath) return true;
  const prefix = parentPath.endsWith("/") ? parentPath : parentPath + "/";
  return childPath.startsWith(prefix);
}

/** Path of file relative to folder with forward slashes, or null when the file is outside the folder. */
export function relativeToFolder(filePath: string, folder: string): string | null {
  if (!isSameOrInside(filePath, folder)) return null;
  const file = normalizeFsPath(filePath);
  const base = normalizeFsPath(folder);
  if (comparablePath(file) === comparablePath(base)) return "";
  return file.slice(base.length).replace(/^\/+/, "");
}

export function joinPath(folder: string, relativePath: string): string {
  const base = normalizeFsPath(folder);
  const rel = toForwardSlashes(relativePath).replace(/^\/+/, "");
  return rel ? `${base}/${rel}` : base;
}

export function fileNameOf(path: string): string {
  const parts = toForwardSlashes(path).split("/").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

/** "mira.png" with attempt 2 -> "mira-2.png". */
export function numberedFileName(fileName: string, attempt: number): string {
  if (attempt <= 1) return fileName;
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return `${fileName}-${attempt}`;
  return `${fileName.slice(0, dot)}-${attempt}${fileName.slice(dot)}`;
}

export function mimeTypeForPath(path: string): string {
  const ext = fileNameOf(path).split(".").pop()?.toLowerCase() ?? "";
  const types: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    svg: "image/svg+xml",
    avif: "image/avif",
  };
  return types[ext] ?? "application/octet-stream";
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
