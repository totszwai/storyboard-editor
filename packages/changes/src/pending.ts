import { deepEqual } from "./diff.js";
import type { ChangeItem, EditChangeItem, MoveChangeItem, PendingChangesState } from "./types.js";

export const PENDING_FILE_PATH = ".story-editor/pending.json";

export interface PersistedPendingFile {
  version: 1;
  updated_at: string;
  items: ChangeItem[];
  review_flags: string[];
}

export function serializePendingChanges(
  state: PendingChangesState,
  updatedAt?: string,
): string {
  const doc: PersistedPendingFile = {
    version: 1,
    updated_at: updatedAt ?? new Date().toISOString(),
    items: state.items,
    review_flags: state.reviewFlags,
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function parsePendingChanges(raw: string): PendingChangesState {
  if (!raw.trim()) return { items: [], reviewFlags: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedPendingFile>;
    const items = Array.isArray(parsed.items) ? (parsed.items as ChangeItem[]) : [];
    const reviewFlags = Array.isArray(parsed.review_flags)
      ? parsed.review_flags.filter((f): f is string => typeof f === "string")
      : [];
    return { items, reviewFlags };
  } catch {
    return { items: [], reviewFlags: [] };
  }
}

export function isMoveChangeItem(item: ChangeItem): item is MoveChangeItem {
  return item.op === "move";
}

export function isNoteChangeItem(item: ChangeItem): item is EditChangeItem {
  return (
    item.op !== "move" &&
    item.entity_id.startsWith("note:") &&
    item.field_path.startsWith("notes/")
  );
}

export function isEditChangeItem(item: ChangeItem): item is EditChangeItem {
  return !isMoveChangeItem(item) && !isNoteChangeItem(item);
}

/** Edit items that carry attribution (accepted suggestions) are persisted so it survives a save. */
export function isAttributedEditItem(item: ChangeItem): item is EditChangeItem {
  return isEditChangeItem(item) && Boolean(item.note);
}

function moveKey(item: MoveChangeItem): string {
  return [
    item.entity_id,
    item.from_parent,
    item.to_parent,
    item.from_index,
    item.to_index,
    item.timestamp,
  ].join("|");
}

function noteItemKey(item: EditChangeItem): string {
  return [item.entity_id, item.field_path, item.timestamp, item.note ?? ""].join("|");
}

function mergeEditItem(items: ChangeItem[], incoming: EditChangeItem): void {
  const existingIdx = items.findIndex(
    (candidate): candidate is EditChangeItem =>
      isEditChangeItem(candidate) &&
      candidate.entity_id === incoming.entity_id &&
      candidate.field_path === incoming.field_path,
  );

  if (existingIdx < 0) {
    items.push(incoming);
    return;
  }

  const existing = items[existingIdx] as EditChangeItem;
  if (deepEqual(existing.before, incoming.after)) {
    items.splice(existingIdx, 1);
    return;
  }

  const mergedNote = incoming.note ?? existing.note;
  items[existingIdx] = {
    ...existing,
    file_path: incoming.file_path ?? existing.file_path,
    after: incoming.after,
    new_revision: incoming.new_revision ?? existing.new_revision,
    author: incoming.author,
    timestamp: incoming.timestamp,
    ...(mergedNote ? { note: mergedNote } : {}),
  };
}

/**
 * Merges pending edits, moves, note activities, and review flags into persisted pending ops.
 * Edits on the same (entity_id, field_path) coalesce while keeping the earliest before/base_revision.
 */
export function mergePendingChanges(
  persisted: PendingChangesState,
  unsaved: PendingChangesState,
): PendingChangesState {
  const seenMoves = new Set<string>();
  const seenNotes = new Set<string>();
  const items: ChangeItem[] = [];

  for (const item of persisted.items) {
    if (isMoveChangeItem(item)) seenMoves.add(moveKey(item));
    if (isNoteChangeItem(item)) seenNotes.add(noteItemKey(item));
    items.push(item);
  }

  for (const item of unsaved.items) {
    if (isMoveChangeItem(item)) {
      const key = moveKey(item);
      if (seenMoves.has(key)) continue;
      seenMoves.add(key);
      items.push(item);
      continue;
    }
    if (isNoteChangeItem(item)) {
      const key = noteItemKey(item);
      if (seenNotes.has(key)) continue;
      seenNotes.add(key);
      items.push(item);
      continue;
    }
    mergeEditItem(items, item);
  }

  const flagSet = new Set<string>([...persisted.reviewFlags, ...unsaved.reviewFlags]);
  return {
    items,
    reviewFlags: Array.from(flagSet),
  };
}

export const mergePendingMoves = mergePendingChanges;

/** Drops items written by the recipient, so a notify never sends someone their own changes. */
export function excludeAuthorItems(state: PendingChangesState, authorId: string): PendingChangesState {
  const author = authorId.trim().toLowerCase();
  return {
    items: state.items.filter((item) => item.author.trim().toLowerCase() !== author),
    reviewFlags: [...state.reviewFlags],
  };
}
