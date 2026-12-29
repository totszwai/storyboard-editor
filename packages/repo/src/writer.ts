import { parseDocument, stringify as stringifyYaml } from "yaml";
import { parseMarkdownFrontmatter } from "./frontmatter.js";
import type { StoryEntity, VirtualFile } from "./types.js";

const DEPRECATED_REVIEW_KEYS = [
  "last_reviewed_revision",
  "last_reviewed_by",
  "last_reviewed_at",
] as const;

export interface BumpMetaResult {
  data: Record<string, unknown>;
  baseRevision: number;
  newRevision: number;
}

export function bumpEntityMeta(
  data: Record<string, unknown>,
  author: string,
  nowIso?: string,
): BumpMetaResult {
  const baseRevision = typeof data.revision === "number" && Number.isInteger(data.revision)
    ? data.revision
    : 0;
  const newRevision = baseRevision + 1;
  const next: Record<string, unknown> = {
    ...data,
    revision: newRevision,
    updated_at: nowIso ?? new Date().toISOString(),
    updated_by: author,
  };
  for (const deprecated of DEPRECATED_REVIEW_KEYS) {
    delete next[deprecated];
  }
  return { data: next, baseRevision, newRevision };
}

function normalizeEol(text: string, eol: string): string {
  const lf = text.replace(/\r\n/g, "\n");
  return eol === "\r\n" ? lf.replace(/\n/g, "\r\n") : lf;
}

/**
 * Updates YAML frontmatter in a markdown file using the yaml Document API so key order
 * and comments are preserved, while keeping the markdown prose body byte-for-byte identical
 * unless `nextBody` is explicitly provided.
 */
export function updateMarkdownFrontmatter(
  raw: string,
  nextData: Record<string, unknown>,
  nextBody?: string,
): string {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const parsed = parseMarkdownFrontmatter(raw);
  const eol = parsed.eol;
  const finalBody = nextBody !== undefined ? nextBody : parsed.body;

  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(nextData)) {
    if (value === undefined) continue;
    if ((DEPRECATED_REVIEW_KEYS as readonly string[]).includes(key)) continue;
    cleaned[key] = value;
  }

  let yamlOut: string;
  if (parsed.hasFrontmatter && !parsed.error) {
    const doc = parseDocument(parsed.yamlText);
    if (doc.contents && typeof (doc.contents as { items?: unknown[] }).items !== "undefined") {
      const existingKeys = new Set<string>();
      for (const pair of (doc.contents as { items: Array<{ key?: { value?: unknown } }> }).items) {
        if (pair.key && typeof pair.key.value === "string") {
          existingKeys.add(pair.key.value);
        }
      }
      for (const key of existingKeys) {
        if (!Object.prototype.hasOwnProperty.call(cleaned, key)) {
          doc.delete(key);
        }
      }
      for (const [key, value] of Object.entries(cleaned)) {
        doc.set(key, value);
      }
      yamlOut = doc.toString({ lineWidth: 0 });
    } else {
      yamlOut = stringifyYaml(cleaned, { lineWidth: 0 });
    }
  } else {
    yamlOut = stringifyYaml(cleaned, { lineWidth: 0 });
  }

  let normalizedYaml = normalizeEol(yamlOut, eol);
  if (normalizedYaml.length > 0 && !normalizedYaml.endsWith(eol)) {
    normalizedYaml += eol;
  }

  return `${bom}---${eol}${normalizedYaml}---${eol}${finalBody}`;
}

export function serializeEntityFile(
  entity: StoryEntity,
  nextData: Record<string, unknown>,
  nextBody?: string,
): VirtualFile {
  if (entity.isJson) {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(nextData)) {
      if (value === undefined) continue;
      if ((DEPRECATED_REVIEW_KEYS as readonly string[]).includes(key)) continue;
      cleaned[key] = value;
    }
    return {
      path: entity.path,
      content: JSON.stringify(cleaned, null, 2) + "\n",
    };
  }

  return {
    path: entity.path,
    content: updateMarkdownFrontmatter(entity.rawContent, nextData, nextBody),
  };
}

export interface ApplyEntityEditOptions {
  author: string;
  nowIso?: string;
  nextBody?: string;
}

export interface ApplyEntityEditResult {
  file: VirtualFile;
  nextData: Record<string, unknown>;
  baseRevision: number;
  newRevision: number;
}

export function applyEntityEdit(
  entity: StoryEntity,
  nextData: Record<string, unknown>,
  options: ApplyEntityEditOptions,
): ApplyEntityEditResult {
  const { data: bumped, baseRevision, newRevision } = bumpEntityMeta(
    nextData,
    options.author,
    options.nowIso,
  );
  const file = serializeEntityFile(entity, bumped, options.nextBody);
  return { file, nextData: bumped, baseRevision, newRevision };
}
