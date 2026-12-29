import { deepEqual, diffEntityFields } from "./diff.js";
import type {
  ChangeItem,
  ChangeSetPayload,
  EditChangeItem,
  MoveChangeItem,
  PendingChangesState,
} from "./types.js";

export function createEmptyPendingChanges(): PendingChangesState {
  return { items: [], reviewFlags: [] };
}

export interface RecordEntityEditParams {
  entityId: string;
  filePath: string;
  beforeData: Record<string, unknown>;
  afterData: Record<string, unknown>;
  beforeBody?: string;
  afterBody?: string;
  baseRevision: number;
  newRevision: number;
  author: string;
  timestamp?: string;
}

export function recordEntityEdit(
  state: PendingChangesState,
  params: RecordEntityEditParams,
): PendingChangesState {
  const timestamp = params.timestamp ?? new Date().toISOString();
  const deltas = diffEntityFields(params.beforeData, params.afterData);

  if (
    params.beforeBody !== undefined &&
    params.afterBody !== undefined &&
    params.beforeBody !== params.afterBody
  ) {
    deltas.push({
      fieldPath: "body",
      before: params.beforeBody,
      after: params.afterBody,
    });
  }

  if (deltas.length === 0) return state;

  const nextItems: ChangeItem[] = [...state.items];
  for (const delta of deltas) {
    const existingIdx = nextItems.findIndex(
      (item): item is EditChangeItem =>
        item.op !== "move" &&
        item.entity_id === params.entityId &&
        item.field_path === delta.fieldPath,
    );

    if (existingIdx >= 0) {
      const existing = nextItems[existingIdx] as EditChangeItem;
      if (deepEqual(existing.before, delta.after)) {
        nextItems.splice(existingIdx, 1);
      } else {
        nextItems[existingIdx] = {
          ...existing,
          after: delta.after,
          new_revision: params.newRevision,
          author: params.author,
          timestamp,
        };
      }
      continue;
    }

    nextItems.push({
      op: "edit",
      entity_id: params.entityId,
      file_path: params.filePath,
      base_revision: params.baseRevision,
      new_revision: params.newRevision,
      field_path: delta.fieldPath,
      before: delta.before,
      after: delta.after,
      author: params.author,
      timestamp,
    });
  }

  return {
    items: nextItems,
    reviewFlags: [...state.reviewFlags],
  };
}

export interface RecordMoveParams {
  entityId: string;
  filePath?: string;
  fromParent: string;
  toParent: string;
  fromIndex: number;
  toIndex: number;
  author: string;
  timestamp?: string;
  note?: string;
  reviewFlags?: string[];
}

export function buildMoveReviewFlags(
  entityId: string,
  fromParent: string,
  toParent: string,
): string[] {
  if (!entityId.startsWith("scene:") || fromParent === toParent) return [];
  const flags: string[] = [];
  if (fromParent.startsWith("ch:")) flags.push(`state-diff-review:${fromParent}`);
  if (toParent.startsWith("ch:")) flags.push(`state-diff-review:${toParent}`);
  return flags;
}

export function recordMove(
  state: PendingChangesState,
  params: RecordMoveParams,
): PendingChangesState {
  const timestamp = params.timestamp ?? new Date().toISOString();
  const moveItem: MoveChangeItem = {
    op: "move",
    entity_id: params.entityId,
    ...(params.filePath ? { file_path: params.filePath } : {}),
    from_parent: params.fromParent,
    to_parent: params.toParent,
    from_index: params.fromIndex,
    to_index: params.toIndex,
    author: params.author,
    timestamp,
    ...(params.note ? { note: params.note } : {}),
  };

  const flagSet = new Set(state.reviewFlags);
  const autoFlags = params.reviewFlags ?? buildMoveReviewFlags(params.entityId, params.fromParent, params.toParent);
  for (const flag of autoFlags) {
    flagSet.add(flag);
  }

  return {
    items: [...state.items, moveItem],
    reviewFlags: Array.from(flagSet),
  };
}

export interface BuildChangeSetOptions {
  id?: string;
  repoSlug: string;
  author: string;
  notify?: string[];
  summaryNote?: string;
  createdAt?: string;
}

export function buildChangeSet(
  state: PendingChangesState,
  options: BuildChangeSetOptions,
): ChangeSetPayload {
  const createdAt = options.createdAt ?? new Date().toISOString();
  const slugTime = createdAt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const id = options.id ?? `cs-${slugTime}`.replace(/^cs-/, "cs:");
  const notify = options.notify && options.notify.length > 0 ? options.notify : ["fable"];

  return {
    id,
    repo_slug: options.repoSlug,
    created_at: createdAt,
    author: options.author,
    notify,
    ...(options.summaryNote ? { summary_note: options.summaryNote } : {}),
    changes: state.items,
    ...(state.reviewFlags.length > 0 ? { review_flags: state.reviewFlags } : {}),
  };
}
