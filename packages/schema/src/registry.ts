import commonSchema from "../schemas/common.schema.json" with { type: "json" };
import seriesSchema from "../schemas/series.schema.json" with { type: "json" };
import bookSchema from "../schemas/book.schema.json" with { type: "json" };
import chapterSchema from "../schemas/chapter.schema.json" with { type: "json" };
import sceneCardSchema from "../schemas/scene-card.schema.json" with { type: "json" };
import characterSchema from "../schemas/character.schema.json" with { type: "json" };
import locationSchema from "../schemas/location.schema.json" with { type: "json" };
import factionSchema from "../schemas/faction.schema.json" with { type: "json" };
import assetEntitySchema from "../schemas/asset-entity.schema.json" with { type: "json" };
import stateDiffSchema from "../schemas/state-diff.schema.json" with { type: "json" };
import audioBibleSchema from "../schemas/audio-bible.schema.json" with { type: "json" };
import artManifestSchema from "../schemas/art-manifest.schema.json" with { type: "json" };
import clearanceRegistrySchema from "../schemas/clearance-registry.schema.json" with { type: "json" };
import chainOfTitleSchema from "../schemas/chain-of-title.schema.json" with { type: "json" };
import rightsAndEditionsSchema from "../schemas/rights-and-editions.schema.json" with { type: "json" };
import changeSetSchema from "../schemas/change-set.schema.json" with { type: "json" };
import noteSchema from "../schemas/note.schema.json" with { type: "json" };
import reviewsSchema from "../schemas/reviews.schema.json" with { type: "json" };
import { parseEntityId } from "./ids.js";

export type EntityKind =
  | "series"
  | "book"
  | "chapter"
  | "scene"
  | "character"
  | "location"
  | "faction"
  | "mech"
  | "prop"
  | "state-diff"
  | "audio-bible"
  | "art-manifest"
  | "clearance-registry"
  | "chain-of-title"
  | "rights-and-editions"
  | "change-set"
  | "note"
  | "reviews";

export type JsonSchemaObject = Record<string, unknown>;

export const COMMON_SCHEMA: JsonSchemaObject = commonSchema;

export const ENTITY_SCHEMAS: Record<EntityKind, JsonSchemaObject> = {
  series: seriesSchema,
  book: bookSchema,
  chapter: chapterSchema,
  scene: sceneCardSchema,
  character: characterSchema,
  location: locationSchema,
  faction: factionSchema,
  mech: assetEntitySchema,
  prop: assetEntitySchema,
  "state-diff": stateDiffSchema,
  "audio-bible": audioBibleSchema,
  "art-manifest": artManifestSchema,
  "clearance-registry": clearanceRegistrySchema,
  "chain-of-title": chainOfTitleSchema,
  "rights-and-editions": rightsAndEditionsSchema,
  "change-set": changeSetSchema,
  note: noteSchema,
  reviews: reviewsSchema,
};

export const ALL_BUNDLED_SCHEMAS: JsonSchemaObject[] = [
  commonSchema,
  seriesSchema,
  bookSchema,
  chapterSchema,
  sceneCardSchema,
  characterSchema,
  locationSchema,
  factionSchema,
  assetEntitySchema,
  stateDiffSchema,
  audioBibleSchema,
  artManifestSchema,
  clearanceRegistrySchema,
  chainOfTitleSchema,
  rightsAndEditionsSchema,
  changeSetSchema,
  noteSchema,
  reviewsSchema,
];

export function getSchemaForKind(kind: EntityKind): JsonSchemaObject {
  return ENTITY_SCHEMAS[kind];
}

function detectSeriesScopedKind(data: Record<string, unknown>, normalizedPath: string): EntityKind {
  if (normalizedPath.endsWith("art/manifest.json") || "style_bible_path" in data || "assets" in data) {
    return "art-manifest";
  }
  if (
    normalizedPath.endsWith("audio-bible.md") ||
    normalizedPath.endsWith("audio/cue-sheet.json") ||
    "sonic_palette" in data ||
    "motifs" in data
  ) {
    return "audio-bible";
  }
  if (normalizedPath.endsWith("clearance-registry.md") || "pre_production_gate" in data) {
    return "clearance-registry";
  }
  if (normalizedPath.endsWith("chain-of-title.md") || "records" in data) {
    return "chain-of-title";
  }
  if (normalizedPath.endsWith("rights-and-editions.md") || "editions" in data) {
    return "rights-and-editions";
  }
  return "series";
}

export function detectEntityKind(
  data: Record<string, unknown>,
  relativePath: string,
): EntityKind | null {
  const normalizedPath = relativePath.replace(/\\/g, "/").toLowerCase();
  if (normalizedPath === ".story-editor/reviews.json" || normalizedPath.endsWith("/.story-editor/reviews.json")) {
    return "reviews";
  }

  const idValue = typeof data.id === "string" ? data.id : "";
  const parsed = parseEntityId(idValue);

  if (parsed) {
    switch (parsed.prefix) {
      case "series":
        return detectSeriesScopedKind(data, normalizedPath);
      case "book":
        return "book";
      case "ch":
        return "chapter";
      case "scene":
        return "scene";
      case "char":
        return "character";
      case "loc":
        return "location";
      case "faction":
        return "faction";
      case "mech":
        return "mech";
      case "prop":
        return "prop";
      case "diff":
        return "state-diff";
      case "cs":
        return "change-set";
      case "note":
        return "note";
      default:
        break;
    }
  }

  if (normalizedPath.startsWith(".notes/")) return "note";
  if (normalizedPath.endsWith("art/manifest.json")) return "art-manifest";
  if (normalizedPath.endsWith("audio/cue-sheet.json") || normalizedPath.endsWith("bible/audio-bible.md")) {
    return "audio-bible";
  }
  if (normalizedPath.endsWith("legal-and-ip/clearance-registry.md")) return "clearance-registry";
  if (normalizedPath.endsWith("legal-and-ip/chain-of-title.md")) return "chain-of-title";
  if (normalizedPath.endsWith("legal-and-ip/rights-and-editions.md")) return "rights-and-editions";
  if (normalizedPath.endsWith("outline/series-arc.md")) return "series";
  if (normalizedPath.endsWith("/card.md")) return "chapter";
  if (normalizedPath.endsWith("/state.md")) return "state-diff";

  return null;
}
