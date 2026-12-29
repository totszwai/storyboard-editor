import {
  resolveSceneProse,
  type NoteAnchor,
  type NoteEntity,
  type StoryEntity,
  type StoryIndex,
  type VirtualFile,
} from "@storyboard-editor/repo";
import { updateNoteAnchorPath } from "./operations.js";
import type { NoteAnchorResolution, ResolvedNoteAnchor } from "./types.js";

function splitFieldPath(fieldPath: string): { segments: string[]; isJsonPointer: boolean } {
  const isJsonPointer = fieldPath.startsWith("/");
  const trimmed = isJsonPointer ? fieldPath.slice(1) : fieldPath;
  const segments = trimmed.split(isJsonPointer ? "/" : ".").filter((seg) => seg.length > 0);
  return { segments, isJsonPointer };
}

function joinFieldPath(segments: string[], isJsonPointer: boolean): string {
  return isJsonPointer ? `/${segments.join("/")}` : segments.join(".");
}

export function resolveFieldPathValue(
  data: Record<string, unknown>,
  fieldPath: string,
): { found: boolean; value: unknown } {
  const { segments } = splitFieldPath(fieldPath);
  if (segments.length === 0) return { found: true, value: data };

  let current: unknown = data;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return { found: false, value: undefined };
      const idx = Number.parseInt(segment, 10);
      if (idx < 0 || idx >= current.length) return { found: false, value: undefined };
      current = current[idx];
      continue;
    }
    if (current !== null && typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, segment)) {
        return { found: false, value: undefined };
      }
      current = record[segment];
      continue;
    }
    return { found: false, value: undefined };
  }
  return { found: true, value: current };
}

export function findQuoteRange(text: string, quote: string): { start: number; end: number } | null {
  if (!quote) return null;
  const exactIndex = text.indexOf(quote);
  if (exactIndex >= 0) {
    return { start: exactIndex, end: exactIndex + quote.length };
  }

  // Whitespace-tolerant fallback so minor wrapping edits still stay anchored
  const tokens = quote.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const escaped = tokens.map((tok) => tok.replace(/[.*+?^$()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(escaped.join("\\s+"), "m");
  const match = regex.exec(text);
  if (!match) return null;
  return { start: match.index, end: match.index + match[0].length };
}

function valueContainsQuote(value: unknown, quote: string): boolean {
  if (typeof value === "string") {
    return findQuoteRange(value, quote) !== null;
  }
  if (value === null || value === undefined) return false;
  return findQuoteRange(JSON.stringify(value), quote) !== null;
}

function findLastArrayIndexSegment(segments: string[]): number {
  for (let i = segments.length - 1; i >= 0; i--) {
    if (/^\d+$/.test(segments[i])) return i;
  }
  return -1;
}

function attemptArrayQuoteReanchor(
  data: Record<string, unknown>,
  fieldPath: string,
  quote: string,
): string | null {
  const { segments, isJsonPointer } = splitFieldPath(fieldPath);
  const indexPos = findLastArrayIndexSegment(segments);
  if (indexPos < 0) return null;

  const arrayPrefix = segments.slice(0, indexPos);
  const tailSegments = segments.slice(indexPos + 1);
  const arrayLookup = resolveFieldPathValue(data, joinFieldPath(arrayPrefix, isJsonPointer));
  if (!arrayLookup.found || !Array.isArray(arrayLookup.value)) return null;

  const items = arrayLookup.value;
  for (let idx = 0; idx < items.length; idx++) {
    const candidate = items[idx];
    const targetVal =
      tailSegments.length === 0
        ? { found: true, value: candidate }
        : candidate !== null && typeof candidate === "object"
          ? resolveFieldPathValue(candidate as Record<string, unknown>, tailSegments.join("."))
          : { found: false, value: undefined };
    if (targetVal.found && valueContainsQuote(targetVal.value, quote)) {
      const updatedSegments = [...arrayPrefix, String(idx), ...tailSegments];
      return joinFieldPath(updatedSegments, isJsonPointer);
    }
  }
  return null;
}

function getEntityProseText(entity: StoryEntity, index: StoryIndex): string {
  if (entity.kind === "scene") {
    return resolveSceneProse(entity, index).prose;
  }
  return entity.body;
}

export function resolveNoteAnchor(
  anchor: NoteAnchor,
  anchorIndex: number,
  index: StoryIndex,
): ResolvedNoteAnchor {
  const entity = index.entitiesById.get(anchor.entity_id);
  if (!entity) {
    if (index.subEntityOwners.has(anchor.entity_id) && !anchor.field_path) {
      return { anchorIndex, anchor, status: "anchored" };
    }
    return {
      anchorIndex,
      anchor,
      status: "orphaned",
      reason: `Entity "${anchor.entity_id}" not found`,
    };
  }

  if (!anchor.field_path) {
    return { anchorIndex, anchor, status: "anchored" };
  }

  if (anchor.field_path === "body") {
    if (!anchor.quote) {
      return { anchorIndex, anchor, status: "anchored" };
    }
    const prose = getEntityProseText(entity, index);
    const range = findQuoteRange(prose, anchor.quote);
    if (range) {
      return {
        anchorIndex,
        anchor,
        status: "anchored",
        matchedQuoteStart: range.start,
        matchedQuoteEnd: range.end,
      };
    }
    return {
      anchorIndex,
      anchor,
      status: "orphaned",
      reason: "Quoted passage no longer matches prose",
    };
  }

  const lookup = resolveFieldPathValue(entity.data, anchor.field_path);
  if (lookup.found && (!anchor.quote || valueContainsQuote(lookup.value, anchor.quote))) {
    return { anchorIndex, anchor, status: "anchored" };
  }

  if (anchor.quote) {
    const reanchoredPath = attemptArrayQuoteReanchor(entity.data, anchor.field_path, anchor.quote);
    if (reanchoredPath) {
      return {
        anchorIndex,
        anchor,
        status: "reanchored",
        updatedFieldPath: reanchoredPath,
      };
    }
  }

  return {
    anchorIndex,
    anchor,
    status: "orphaned",
    reason: lookup.found
      ? `Quoted text not found at "${anchor.field_path}"`
      : `Field "${anchor.field_path}" not found`,
  };
}

export function resolveNoteAnchors(note: NoteEntity, index: StoryIndex): NoteAnchorResolution {
  const anchors = note.anchors.map((anchor, idx) => resolveNoteAnchor(anchor, idx, index));
  const isOrphaned = anchors.some((a) => a.status === "orphaned");
  const needsPathUpdate = anchors.some((a) => a.status === "reanchored");
  return {
    noteId: note.id,
    anchors,
    isOrphaned,
    needsPathUpdate,
  };
}

/**
 * Checks all notes anchored to an entity after its frontmatter changes and updates
 * any array-indexed field_path whose quote moved to a different array index.
 */
export function reanchorNotesForEntityData(
  entityId: string,
  nextData: Record<string, unknown>,
  notes: NoteEntity[],
): { updatedNotes: NoteEntity[]; updatedFiles: VirtualFile[] } {
  const updatedNotes: NoteEntity[] = [];
  const updatedFiles: VirtualFile[] = [];

  for (const note of notes) {
    let currentNote = note;
    let changed = false;

    for (let i = 0; i < currentNote.anchors.length; i++) {
      const anchor = currentNote.anchors[i];
      if (anchor.entity_id !== entityId || !anchor.field_path || anchor.field_path === "body" || !anchor.quote) {
        continue;
      }
      const lookup = resolveFieldPathValue(nextData, anchor.field_path);
      if (lookup.found && valueContainsQuote(lookup.value, anchor.quote)) {
        continue;
      }
      const nextPath = attemptArrayQuoteReanchor(nextData, anchor.field_path, anchor.quote);
      if (nextPath && nextPath !== anchor.field_path) {
        const res = updateNoteAnchorPath(currentNote, i, nextPath);
        currentNote = res.note;
        changed = true;
      }
    }

    if (changed) {
      updatedNotes.push(currentNote);
      updatedFiles.push({ path: currentNote.path, content: currentNote.rawContent });
    }
  }

  return { updatedNotes, updatedFiles };
}
