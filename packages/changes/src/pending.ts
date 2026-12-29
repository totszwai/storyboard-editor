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

/**
 * Merges newly saved pending moves, note activities, and review flags into persisted pending ops.
 */
export function mergePendingMoves(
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
    }
  }

  const flagSet = new Set<string>([...persisted.reviewFlags, ...unsaved.reviewFlags]);
  return {
    items,
    reviewFlags: Array.from(flagSet),
  };
}
