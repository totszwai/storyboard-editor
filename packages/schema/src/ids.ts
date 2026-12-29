export const ID_PREFIXES = [
  "series",
  "book",
  "act",
  "ch",
  "scene",
  "char",
  "loc",
  "mech",
  "prop",
  "faction",
  "motif",
  "sfx",
  "voice",
  "song",
  "term",
  "asset",
  "diff",
  "cs",
  "note",
] as const;

export type IdPrefix = (typeof ID_PREFIXES)[number];

export interface ParsedEntityId {
  raw: string;
  baseId: string;
  prefix: IdPrefix;
  slug: string;
  variant?: string;
}

// Tolerant of both positional (ch:01-01) and slug (ch:sluice-gate) IDs, plus optional @variant.
const TYPED_ID_REGEX =
  /^(series|book|act|ch|scene|char|loc|mech|prop|faction|motif|sfx|voice|song|term|asset|diff|cs|note):([a-z0-9]+(?:-[a-z0-9]+)*)(?:@([a-z0-9]+(?:-[a-z0-9]+)*))?$/;

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

export function parseEntityId(value: string): ParsedEntityId | null {
  const match = TYPED_ID_REGEX.exec(value);
  if (!match) return null;
  const prefix = match[1] as IdPrefix;
  const slug = match[2];
  const variant = match[3];
  return {
    raw: value,
    baseId: `${prefix}:${slug}`,
    prefix,
    slug,
    ...(variant ? { variant } : {}),
  };
}

export function isTypedId(value: unknown): value is string {
  return typeof value === "string" && TYPED_ID_REGEX.test(value);
}

export function isVariantRef(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parsed = parseEntityId(value);
  return parsed !== null && parsed.variant !== undefined;
}

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_REGEX.test(value);
}
