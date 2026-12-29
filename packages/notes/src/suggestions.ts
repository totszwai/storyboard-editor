import {
  resolveProseFilePath,
  resolveSceneProse,
  type NoteAnchor,
  type NoteEntity,
  type StoryEntity,
  type StoryIndex,
} from "@storyboard-editor/repo";
import { resolveFieldPathValue } from "./anchoring.js";

export interface SuggestionTarget {
  entity: StoryEntity;
  fieldPath: string;
  /** Repo path of the file holding the text (external prose_file or the entity file). */
  filePath: string;
  text: string;
  isExternalProse: boolean;
}

export type SuggestionMatch =
  | { status: "matched"; start: number; end: number }
  | { status: "stale"; reason: string };

const CONTEXT_LENGTH = 32;

export function isSuggestion(note: NoteEntity): boolean {
  return note.kind === "suggestion";
}

export function getSuggestionAnchor(note: NoteEntity): NoteAnchor | undefined {
  return note.anchors.find((anchor) => anchor.quote) ?? note.anchors[0];
}

export function getSuggestionProposedText(note: NoteEntity): string {
  return typeof note.data.proposed_text === "string" ? note.data.proposed_text : "";
}

/** Locates the text a suggestion's anchor points at: scene prose for `body`, otherwise a string field. */
export function getSuggestionTarget(
  anchor: NoteAnchor,
  index: StoryIndex,
): SuggestionTarget | { error: string } {
  const entity = index.entitiesById.get(anchor.entity_id);
  if (!entity) return { error: `Entity "${anchor.entity_id}" not found.` };
  const fieldPath = anchor.field_path ?? "body";

  if (fieldPath === "body") {
    if (entity.kind === "scene") {
      const resolved = resolveSceneProse(entity, index);
      if (resolved.missing) return { error: `Prose file "${resolved.sourcePath}" not found.` };
      const proseFile = typeof entity.data.prose_file === "string" ? entity.data.prose_file.trim() : "";
      const externalPath = proseFile ? resolveProseFilePath(entity.path, proseFile, index) : null;
      return {
        entity,
        fieldPath,
        filePath: resolved.sourcePath,
        text: resolved.prose,
        isExternalProse: Boolean(externalPath && externalPath !== entity.path),
      };
    }
    if (entity.isJson) return { error: `Entity "${entity.id}" has no markdown body.` };
    return { entity, fieldPath, filePath: entity.path, text: entity.body, isExternalProse: false };
  }

  const lookup = resolveFieldPathValue(entity.data, fieldPath);
  if (!lookup.found || typeof lookup.value !== "string") {
    return { error: `Field "${fieldPath}" on "${entity.id}" is not a text field.` };
  }
  return { entity, fieldPath, filePath: entity.path, text: lookup.value, isExternalProse: false };
}

function findAllOccurrences(text: string, quote: string): number[] {
  const starts: number[] = [];
  let from = 0;
  while (quote) {
    const found = text.indexOf(quote, from);
    if (found < 0) break;
    starts.push(found);
    from = found + 1;
  }
  return starts;
}

/**
 * Finds the exact quoted span in the current text. Repeated quotes are disambiguated by the
 * stored offsets, then by prefix/suffix context. Anything else is stale.
 */
export function matchSuggestionQuote(text: string, anchor: NoteAnchor): SuggestionMatch {
  const quote = anchor.quote ?? "";
  if (!quote) return { status: "stale", reason: "Suggestion has no quote." };
  const starts = findAllOccurrences(text, quote);
  if (starts.length === 0) {
    return { status: "stale", reason: "Quoted text no longer appears in the current text." };
  }
  if (starts.length === 1) return { status: "matched", start: starts[0], end: starts[0] + quote.length };

  if (anchor.start !== undefined && starts.includes(anchor.start)) {
    return { status: "matched", start: anchor.start, end: anchor.start + quote.length };
  }
  if (anchor.prefix !== undefined || anchor.suffix !== undefined) {
    const byContext = starts.filter(
      (start) =>
        (anchor.prefix === undefined || text.slice(Math.max(0, start - anchor.prefix.length), start) === anchor.prefix) &&
        (anchor.suffix === undefined ||
          text.slice(start + quote.length, start + quote.length + anchor.suffix.length) === anchor.suffix),
    );
    if (byContext.length === 1) {
      return { status: "matched", start: byContext[0], end: byContext[0] + quote.length };
    }
  }
  return {
    status: "stale",
    reason: `Quoted text appears ${starts.length} times and its stored position or context no longer identifies one.`,
  };
}

export interface SuggestionState {
  target?: SuggestionTarget;
  match: SuggestionMatch;
}

export function evaluateSuggestion(note: NoteEntity, index: StoryIndex): SuggestionState {
  const anchor = getSuggestionAnchor(note);
  if (!anchor) return { match: { status: "stale", reason: "Suggestion has no anchor." } };
  const target = getSuggestionTarget(anchor, index);
  if ("error" in target) return { match: { status: "stale", reason: target.error } };
  return { target, match: matchSuggestionQuote(target.text, anchor) };
}

/** Context stored on a new suggestion anchor so repeated quotes can be re-found later. */
export function buildSuggestionContext(
  text: string,
  start: number,
  end: number,
): Pick<NoteAnchor, "start" | "end" | "prefix" | "suffix"> {
  return {
    start,
    end,
    prefix: text.slice(Math.max(0, start - CONTEXT_LENGTH), start),
    suffix: text.slice(end, end + CONTEXT_LENGTH),
  };
}

export function replaceRange(text: string, start: number, end: number, replacement: string): string {
  return text.slice(0, start) + replacement + text.slice(end);
}

/** Returns a copy of frontmatter data with a string value set at a dot or JSON-pointer path. */
export function setSuggestionFieldValue(
  data: Record<string, unknown>,
  fieldPath: string,
  value: string,
): Record<string, unknown> {
  const isPointer = fieldPath.startsWith("/");
  const segments = fieldPath
    .slice(isPointer ? 1 : 0)
    .split(isPointer ? "/" : ".")
    .filter(Boolean);
  const next = structuredClone(data);
  let cursor: unknown = next;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    cursor = Array.isArray(cursor) ? cursor[Number(segment)] : (cursor as Record<string, unknown>)[segment];
    if (cursor === null || typeof cursor !== "object") return next;
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(cursor)) cursor[Number(last)] = value;
  else if (cursor !== null && typeof cursor === "object") (cursor as Record<string, unknown>)[last] = value;
  return next;
}
