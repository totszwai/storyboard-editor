import { parseEntityId, type IdPrefix } from "@storyboard-editor/schema";
import type { VirtualFile } from "./types.js";
import { updateMarkdownFrontmatter } from "./writer.js";
import { bibleSheetPath } from "./entityFolders.js";

export type CreatableStubPrefix = "char" | "loc" | "faction" | "mech" | "prop";

export const CREATABLE_STUB_PREFIXES = new Set<IdPrefix>([
  "char",
  "loc",
  "faction",
  "mech",
  "prop",
]);

export function canCreateStubSheet(targetId: string): boolean {
  const parsed = parseEntityId(targetId);
  return Boolean(parsed && CREATABLE_STUB_PREFIXES.has(parsed.prefix));
}

function slugToDisplayName(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeStubFields(
  base: Record<string, unknown>,
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = mergeStubFields(result[key] as Record<string, unknown>, value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

export interface BuiltStubSheet {
  file: VirtualFile;
  data: Record<string, unknown>;
  body: string;
}

export function buildStubSheet(
  targetId: string,
  author: string,
  options?: {
    nowIso?: string;
    fields?: Record<string, unknown>;
    body?: string;
  },
): BuiltStubSheet | null {
  const parsed = parseEntityId(targetId);
  if (!parsed || !CREATABLE_STUB_PREFIXES.has(parsed.prefix)) return null;

  const timestamp = options?.nowIso ?? new Date().toISOString();
  const displayName =
    (typeof options?.fields?.name === "string" && options.fields.name.trim()) ||
    slugToDisplayName(parsed.slug) ||
    parsed.slug;
  const meta = {
    revision: 1,
    updated_at: timestamp,
    updated_by: author.trim() || "eric",
    canon_status: "draft",
  };

  let path: string;
  let baseData: Record<string, unknown>;

  switch (parsed.prefix) {
    case "char":
      path = bibleSheetPath("char", parsed.slug)!;
      baseData = {
        id: parsed.baseId,
        name: displayName,
        role: "TBD",
        core_want: "TBD",
        internal_flaw: "TBD",
        visual_anchor: {
          height_cm: 170,
          build: "TBD",
          silhouette_markers: ["marker-1", "marker-2", "marker-3"],
          hex_palette: ["#4A5568", "#CBD5E0"],
          wardrobe_default: "TBD",
        },
        expression_and_voice: {
          mask_vs_real: "TBD",
          speech_rhythm_shift: "TBD",
        },
        ...meta,
      };
      break;
    case "loc":
      path = bibleSheetPath("loc", parsed.slug)!;
      baseData = {
        id: parsed.baseId,
        name: displayName,
        visual_anchor: {
          landmarks: ["TBD"],
          sightlines: ["TBD"],
          default_lighting: "TBD",
          default_weather: "TBD",
        },
        ...meta,
      };
      break;
    case "faction":
      path = bibleSheetPath("faction", parsed.slug)!;
      baseData = {
        id: parsed.baseId,
        name: displayName,
        motives: ["TBD"],
        resources: ["TBD"],
        ...meta,
      };
      break;
    case "mech":
    case "prop":
      path = bibleSheetPath(parsed.prefix, parsed.slug)!;
      baseData = {
        id: parsed.baseId,
        kind: parsed.prefix === "mech" ? "mech" : "prop",
        name: displayName,
        visual_anchor: {
          dimensions_m: { height: 1 },
          materials: ["TBD"],
          hex_palette: ["#4A5568", "#CBD5E0"],
        },
        ...meta,
      };
      break;
    default:
      return null;
  }

  const merged = options?.fields ? mergeStubFields(baseData, options.fields) : baseData;
  // Ensure canonical identity and initial metadata remain intact
  const data: Record<string, unknown> = {
    ...merged,
    id: parsed.baseId,
    revision: 1,
    updated_at: timestamp,
    updated_by: meta.updated_by,
  };
  if (parsed.prefix === "mech" || parsed.prefix === "prop") {
    data.kind = parsed.prefix;
  }

  const body =
    options?.body !== undefined
      ? options.body
      : `\n# ${String(data.name ?? displayName)}\n\n*Stub sheet created by Storyboard Editor.*\n`;
  const content = updateMarkdownFrontmatter("", data, body);
  return { file: { path, content }, data, body };
}

export function buildStubSheetFile(
  targetId: string,
  author: string,
  nowIso?: string,
): VirtualFile | null {
  const built = buildStubSheet(targetId, author, { nowIso });
  return built ? built.file : null;
}
