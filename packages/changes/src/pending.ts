import type { ChangeItem, MoveChangeItem, PendingChangesState } from "./types.js";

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

function isMoveItem(item: ChangeItem): item is MoveChangeItem {
  return item.op === "move";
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

/**
 * Merges newly saved pending moves and review flags into persisted pending ops.
 */
export function mergePendingMoves(
  persisted: PendingChangesState,
  unsaved: PendingChangesState,
): PendingChangesState {
  const seenMoves = new Set<string>();
  const items: ChangeItem[] = [];

  for (const item of persisted.items) {
    if (isMoveItem(item)) seenMoves.add(moveKey(item));
    items.push(item);
  }

  for (const item of unsaved.items) {
    if (!isMoveItem(item)) continue;
    const key = moveKey(item);
    if (seenMoves.has(key)) continue;
    seenMoves.add(key);
    items.push(item);
  }

  const flagSet = new Set<string>([...persisted.reviewFlags, ...unsaved.reviewFlags]);
  return {
    items,
    reviewFlags: Array.from(flagSet),
  };
}
