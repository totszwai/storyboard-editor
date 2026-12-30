import type { IdPrefix } from "@storyboard-editor/schema";

export type FolderedPrefix = "char" | "loc" | "faction" | "mech" | "prop";

/** Standard story layout: definitions in bible/<folder>/<slug>.md, art in assets/<folder>/<slug>/. */
export const ENTITY_FOLDER_BY_PREFIX: Record<FolderedPrefix, string> = {
  char: "characters",
  loc: "locations",
  faction: "factions",
  mech: "tech",
  prop: "props",
};

function folderFor(prefix: IdPrefix): string | null {
  return (ENTITY_FOLDER_BY_PREFIX as Record<string, string | undefined>)[prefix] ?? null;
}

/** Repo-relative path of a new definition sheet, or null when the prefix has no standard folder. */
export function bibleSheetPath(prefix: IdPrefix, slug: string): string | null {
  const folder = folderFor(prefix);
  return folder ? `bible/${folder}/${slug}.md` : null;
}

/** Repo-relative folder holding an entity's art, or null when the prefix has no standard folder. */
export function entityAssetsFolder(prefix: IdPrefix, slug: string): string | null {
  const folder = folderFor(prefix);
  return folder ? `assets/${folder}/${slug}` : null;
}
