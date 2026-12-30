import { parseEntityId } from "@storyboard-editor/schema";
import type { StoryEntity, StoryIndex } from "@storyboard-editor/repo";
import { fileNameOf } from "../assets/assetPaths.js";
import {
  collectGalleryImages,
  isAssetRef,
  listManifestAssets,
  type AssetRef,
  type GalleryImage,
} from "./artManifestModel.js";

export interface ArtSlot {
  /** File base name of the slot, e.g. "turnaround" or "variant-gown". */
  base: string;
  assetType: string;
  label: string;
}

const SHARED_SLOTS: ArtSlot[] = [
  { base: "key-art", assetType: "key-art", label: "Key art" },
  { base: "color-script", assetType: "color-script", label: "Color script" },
];

const KIND_SLOTS: Record<string, ArtSlot[]> = {
  character: [
    { base: "portraits", assetType: "portraits", label: "Portraits" },
    { base: "turnaround", assetType: "turnaround", label: "Turnaround" },
    { base: "expressions", assetType: "expression-sheet", label: "Expressions" },
  ],
  location: [{ base: "environment-plate", assetType: "environment-plate", label: "Environment plate" }],
  mech: [{ base: "mech-ortho", assetType: "mech-ortho", label: "Mech ortho" }],
  prop: [{ base: "prop-sheet", assetType: "prop-sheet", label: "Prop sheet" }],
};

export function referenceSlotsForKind(kind: string): ArtSlot[] {
  return [...(KIND_SLOTS[kind] ?? []), ...SHARED_SLOTS];
}

export function variantSlot(variant: string, label: string): ArtSlot {
  return { base: "variant-" + variant, assetType: "concept", label };
}

function comparable(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.?\/+/, "").toLowerCase();
}

function splitName(path: string): { stem: string; extension: string } {
  const name = fileNameOf(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { stem: name.slice(0, dot), extension: name.slice(dot) } : { stem: name, extension: "" };
}

/** Archived images are named <base>-YYYYMMDDHHmmss[-n].<ext>. */
export function isArchivedAssetPath(path: string): boolean {
  return /-\d{14}(-\d+)?$/.test(splitName(path).stem);
}

function folderOf(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.slice(0, normalized.lastIndexOf("/")).toLowerCase();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export interface SlotImage extends GalleryImage {
  asset_id: string;
}

export interface ArtSections {
  reference: { slot: ArtSlot; image: SlotImage | null }[];
  concepts: GalleryImage[];
}

function slotMatchesPath(slot: ArtSlot, path: string, slug: string): boolean {
  const stem = splitName(path).stem.toLowerCase();
  return stem === slot.base || stem === slug + "-" + slot.base;
}

/**
 * Splits an entity's images into reference slots and concept art.
 * A slot image is the file named <slot>.<ext> in the entity folder, else a linked image of the slot's type.
 * Archived files are hidden everywhere.
 */
export function buildArtSections(
  entity: StoryEntity,
  index: StoryIndex,
  folderPaths: string[],
  folder: string | null,
): ArtSections {
  const slug = parseEntityId(entity.id)?.slug ?? "";
  const manifestAssets = listManifestAssets(index);
  const linked = collectGalleryImages(entity, index).filter((image) => !isArchivedAssetPath(image.path));
  const linkedPaths = new Set(linked.map((image) => comparable(image.path)));
  const folderImages: GalleryImage[] = folderPaths
    .filter((path) => !isArchivedAssetPath(path) && !linkedPaths.has(comparable(path)))
    .map((path) => ({ asset_id: path, path, label: fileNameOf(path) + " (not linked)", unlinked: true }));
  const all = [...linked, ...folderImages];

  const expressionRef = asRecord(entity.data.expression_and_voice)?.expression_sheet_ref;
  const expressionId = isAssetRef(expressionRef) ? expressionRef.asset_id : null;
  const variantIds = new Set<string>();
  const variants = asRecord(entity.data.visual_anchor)?.variants;
  if (Array.isArray(variants)) {
    for (const variant of variants) {
      const ref = asRecord(variant)?.asset_ref;
      if (isAssetRef(ref)) variantIds.add(ref.asset_id);
    }
  }

  const slots = referenceSlotsForKind(entity.kind);
  const used = new Set<string>();
  const reference = slots.map((slot) => {
    const inFolder = (image: GalleryImage) => !folder || folderOf(image.path) === folder.toLowerCase();
    const byName = all.find((image) => inFolder(image) && slotMatchesPath(slot, image.path, slug));
    const byType = linked.find(
      (image) =>
        !used.has(image.asset_id) &&
        (image.asset_type === slot.assetType || (slot.base === "expressions" && image.asset_id === expressionId)) &&
        !slots.some((other) => other !== slot && slotMatchesPath(other, image.path, slug)),
    );
    const image = byName ?? byType ?? null;
    if (image) used.add(image.asset_id);
    return { slot, image };
  });

  const concepts = all.filter((image) => {
    if (used.has(image.asset_id) || variantIds.has(image.asset_id)) return false;
    return !slots.some((slot) => slotMatchesPath(slot, image.path, slug));
  });
  return { reference, concepts };
}

/** The variant image linked on visual_anchor.variants[i], if any and not archived. */
export function variantImage(value: unknown, index: StoryIndex): GalleryImage | null {
  if (!isAssetRef(value)) return null;
  const manifestAsset = listManifestAssets(index).find((asset) => asset.asset_id === value.asset_id);
  const path = manifestAsset?.path ?? value.path;
  if (isArchivedAssetPath(path)) return null;
  return { asset_id: value.asset_id, path, label: value.asset_id };
}

export type { AssetRef };
