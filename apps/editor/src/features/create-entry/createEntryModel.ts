import {
  buildStubSheet,
  canCreateStubSheet,
  type BuiltStubSheet,
  type CreatableStubPrefix,
  type StoryIndex,
  type VirtualFile,
} from "@storyboard-editor/repo";
import { parseEntityId } from "@storyboard-editor/schema";

/** Lowercase a-z0-9 slug with single hyphens, matching the ID grammar in schema ids.ts. */
export function slugifyName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function stubSheetPath(targetId: string): string | null {
  const parsed = parseEntityId(targetId);
  if (!parsed || !canCreateStubSheet(targetId)) return null;
  switch (parsed.prefix) {
    case "char":
      return `bible/characters/${parsed.slug}.md`;
    case "loc":
      return `bible/locations/${parsed.slug}.md`;
    case "faction":
      return `bible/factions/${parsed.slug}.md`;
    default:
      // mech and prop share one folder
      return `bible/tech-and-props/${parsed.slug}.md`;
  }
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
}

/** Returns an error message when the ID or its file already exists, otherwise null. */
export function findDuplicateEntry(
  targetId: string,
  index: StoryIndex,
  files: VirtualFile[],
): string | null {
  const parsed = parseEntityId(targetId);
  const path = stubSheetPath(targetId);
  if (!parsed || !path) return `"${targetId}" is not a creatable ID.`;

  const candidateIds = [parsed.baseId];
  if (parsed.prefix === "mech") candidateIds.push(`prop:${parsed.slug}`);
  if (parsed.prefix === "prop") candidateIds.push(`mech:${parsed.slug}`);
  const existingId = candidateIds.find(
    (id) => index.entitiesById.has(id) || index.subEntityOwners.has(id),
  );
  if (existingId) return `${existingId} already exists.`;

  if (files.some((file) => normalizePath(file.path) === path)) return `${path} already exists.`;
  return null;
}

export interface NewEntryResult {
  sheet?: BuiltStubSheet;
  error?: string;
}

/** Builds a stub sheet for prefix + typed name, refusing empty slugs and duplicates. */
export function buildNamedEntry(
  prefix: CreatableStubPrefix,
  name: string,
  author: string,
  index: StoryIndex,
  files: VirtualFile[],
): NewEntryResult {
  const trimmedName = name.trim();
  const slug = slugifyName(trimmedName);
  if (!slug) return { error: "Enter a name with at least one letter or digit." };
  const targetId = `${prefix}:${slug}`;
  const duplicate = findDuplicateEntry(targetId, index, files);
  if (duplicate) return { error: duplicate };
  const sheet = buildStubSheet(targetId, author, { fields: { name: trimmedName } });
  return sheet ? { sheet } : { error: `Could not create ${targetId}.` };
}
