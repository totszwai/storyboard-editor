import { createSchemaValidator, type SchemaValidationIssue } from "@storyboard-editor/schema";
import { deepEqual, diffEntityFields } from "./diff.js";
import { isAttributedEditItem, isNoteChangeItem } from "./pending.js";
import { formatChangeSetId } from "./webhook.js";
import type {
  ChangeItem,
  ChangeSetPayload,
  EditChangeItem,
  EntityDiffSummary,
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
  /** Optional attribution kept on the change, e.g. "suggested by muse". */
  note?: string;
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
          ...(params.note ? { note: params.note } : {}),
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
      ...(params.note ? { note: params.note } : {}),
    });
  }

  return {
    items: nextItems,
    reviewFlags: [...state.reviewFlags],
  };
}

export interface RecordCreatedSheetParams {
  entityId: string;
  filePath: string;
  name: string;
  author: string;
  timestamp?: string;
}

/** Records a newly created sheet as one edit item (field_path "created", before null). */
export function recordCreatedSheet(
  state: PendingChangesState,
  params: RecordCreatedSheetParams,
): PendingChangesState {
  const item: EditChangeItem = {
    op: "edit",
    entity_id: params.entityId,
    file_path: params.filePath,
    base_revision: 0,
    new_revision: 1,
    field_path: "created",
    before: null,
    after: params.name,
    author: params.author,
    timestamp: params.timestamp ?? new Date().toISOString(),
  };
  return { items: [...state.items, item], reviewFlags: [...state.reviewFlags] };
}

export type NoteActivityAction = "create" | "reply" | "edit" | "resolve" | "wontfix" | "reopen";

export interface RecordNoteActivityParams {
  noteId: string;
  filePath: string;
  action: NoteActivityAction;
  before: unknown;
  after: unknown;
  author: string;
  timestamp?: string;
  summary?: string;
}

/**
 * Records a note create/reply/resolve action in pending changes without bumping
 * any story entity revision.
 */
export function recordNoteActivity(
  state: PendingChangesState,
  params: RecordNoteActivityParams,
): PendingChangesState {
  const timestamp = params.timestamp ?? new Date().toISOString();
  const item: EditChangeItem = {
    op: "edit",
    entity_id: params.noteId,
    file_path: params.filePath,
    field_path: `notes/${params.noteId}`,
    before: params.before,
    after: params.after,
    author: params.author,
    timestamp,
    note: params.summary ?? `note:${params.action}`,
  };

  return {
    items: [...state.items, item],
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
  const autoFlags =
    params.reviewFlags ?? buildMoveReviewFlags(params.entityId, params.fromParent, params.toParent);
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
  const id = options.id ?? formatChangeSetId(new Date(createdAt), 1);
  const notify =
    options.notify && options.notify.length > 0 ? Array.from(new Set(options.notify)) : ["fable"];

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

export function summarizeNoteItems(noteItems: EditChangeItem[]): string {
  if (noteItems.length === 0) return "";
  const parts = noteItems.map((item) => {
    const label = item.note ? `${item.note} (${item.entity_id})` : item.entity_id;
    return label;
  });
  return `Notes updated: ${parts.join(", ")}`;
}

/**
 * Includes note edit items in a change-set when the resulting payload validates
 * against change-set.schema.json; otherwise omits them and appends a summary_note line.
 */
export function applyNoteItemsToChangeSet(
  basePayload: ChangeSetPayload,
  noteItems: EditChangeItem[],
  validator: (payload: ChangeSetPayload) => SchemaValidationIssue[] = validateChangeSet,
): { payload: ChangeSetPayload; notesIncludedInChanges: boolean } {
  if (noteItems.length === 0) {
    return { payload: basePayload, notesIncludedInChanges: false };
  }

  const candidate: ChangeSetPayload = {
    ...basePayload,
    changes: [...basePayload.changes, ...noteItems],
  };

  if (validator(candidate).length === 0) {
    return { payload: candidate, notesIncludedInChanges: true };
  }

  const noteSummary = summarizeNoteItems(noteItems);
  const summaryNote = basePayload.summary_note
    ? `${basePayload.summary_note}\n${noteSummary}`
    : noteSummary;

  return {
    payload: {
      ...basePayload,
      summary_note: summaryNote,
    },
    notesIncludedInChanges: false,
  };
}


/**
 * Builds a change-set solely from pending edits, moves, and note items recorded
 * since the last Notify (never diffing unreviewed entities against an empty baseline).
 */
export function buildChangeSetFromPending(
  pending: PendingChangesState,
  options: BuildChangeSetOptions,
  validator: (payload: ChangeSetPayload) => SchemaValidationIssue[] = validateChangeSet,
): ChangeSetPayload {
  const createdAt = options.createdAt ?? new Date().toISOString();
  const nonNoteItems: ChangeItem[] = [];
  const noteItems: EditChangeItem[] = [];

  for (const item of pending.items) {
    if (isNoteChangeItem(item)) {
      noteItems.push(item);
    } else {
      nonNoteItems.push(item);
    }
  }

  const basePayload = buildChangeSet(
    { items: nonNoteItems, reviewFlags: pending.reviewFlags },
    { ...options, createdAt },
  );

  return applyNoteItemsToChangeSet(basePayload, noteItems, validator).payload;
}

export function buildChangeSetFromDiffs(
  diffs: EntityDiffSummary[],
  pending: PendingChangesState,
  options: BuildChangeSetOptions,
  validator: (payload: ChangeSetPayload) => SchemaValidationIssue[] = validateChangeSet,
): ChangeSetPayload {
  const createdAt = options.createdAt ?? new Date().toISOString();
  const items: ChangeItem[] = [];

  for (const diff of diffs) {
    const newRevision = Math.max(1, diff.entity.revision);
    for (const delta of diff.fieldDeltas) {
      items.push({
        op: "edit",
        entity_id: diff.entity.id,
        file_path: diff.entity.path,
        base_revision: diff.cursorRevision,
        new_revision: newRevision,
        field_path: delta.fieldPath,
        before: delta.before,
        after: delta.after,
        author: options.author,
        timestamp: createdAt,
      });
    }
    if (diff.bodyChanged) {
      items.push({
        op: "edit",
        entity_id: diff.entity.id,
        file_path: diff.entity.path,
        base_revision: diff.cursorRevision,
        new_revision: newRevision,
        field_path: "body",
        before: diff.bodyBefore ?? "",
        after: diff.bodyAfter ?? diff.entity.body,
        author: options.author,
        timestamp: createdAt,
      });
    }
  }

  const noteItems: EditChangeItem[] = [];
  for (const item of pending.items) {
    if (item.op === "move") {
      items.push(item);
    } else if (isNoteChangeItem(item)) {
      noteItems.push(item);
    }
  }

  // Carry attribution (e.g. accepted suggestions) onto the diff-derived edit.
  for (const item of pending.items) {
    if (!isAttributedEditItem(item)) continue;
    const target = items.find(
      (candidate): candidate is EditChangeItem =>
        candidate.op !== "move" &&
        candidate.entity_id === item.entity_id &&
        candidate.field_path === item.field_path,
    );
    if (target && !target.note) target.note = item.note;
  }

  const basePayload = buildChangeSet(
    { items, reviewFlags: pending.reviewFlags },
    { ...options, createdAt },
  );

  return applyNoteItemsToChangeSet(basePayload, noteItems, validator).payload;
}

export function validateChangeSet(payload: ChangeSetPayload): SchemaValidationIssue[] {
  const validator = createSchemaValidator();
  return validator.validate("change-set", payload);
}
