export const NOTES_DIR = ".notes";

function formatYyyymmdd(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

export function slugifyNoteTitle(title: string, maxLength = 42): string {
  const normalized = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return normalized || "note";
}

export function extractNoteSlug(noteIdOrPath: string): string {
  if (noteIdOrPath.startsWith("note:")) {
    return noteIdOrPath.slice("note:".length);
  }
  const normalized = noteIdOrPath.replace(/\\/g, "/");
  const fileName = normalized.split("/").pop() ?? normalized;
  return fileName.replace(/\.md$/i, "");
}

export function buildNoteSlug(
  title: string,
  existingSlugs: Iterable<string>,
  date: Date = new Date(),
): string {
  const used = new Set<string>();
  for (const item of existingSlugs) {
    used.add(extractNoteSlug(item));
  }

  const base = `${formatYyyymmdd(date)}-${slugifyNoteTitle(title)}`;
  if (!used.has(base)) return base;

  let counter = 2;
  while (used.has(`${base}-${counter}`)) {
    counter += 1;
  }
  return `${base}-${counter}`;
}

export function noteIdFromSlug(slug: string): string {
  return `note:${slug}`;
}

export function noteFilePathFromSlug(slug: string): string {
  return `${NOTES_DIR}/${slug}.md`;
}
