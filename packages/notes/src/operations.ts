import type { NoteAnchor, NoteEntity, NoteReply, VirtualFile } from "@storyboard-editor/repo";
import { serializeNoteFile, validateNoteFrontmatter } from "./io.js";
import { clearReadByExcept } from "./readState.js";
import { buildNoteSlug, noteFilePathFromSlug, noteIdFromSlug } from "./slug.js";
import type {
  CreateNoteInput,
  NoteStatus,
  ReplyNoteInput,
  SetNoteStatusOptions,
} from "./types.js";

export interface NoteMutationResult {
  note: NoteEntity;
  file: VirtualFile;
}

function assertValidNoteData(data: Record<string, unknown>): void {
  const issues = validateNoteFrontmatter(data);
  if (issues.length > 0) {
    throw new Error(
      `Invalid note frontmatter: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
    );
  }
}

function sanitizeAnchors(anchors: NoteAnchor[]): NoteAnchor[] {
  return anchors.map((anchor) => ({
    entity_id: anchor.entity_id,
    ...(anchor.field_path ? { field_path: anchor.field_path } : {}),
    ...(anchor.quote ? { quote: anchor.quote } : {}),
    ...(anchor.start !== undefined ? { start: anchor.start } : {}),
    ...(anchor.end !== undefined ? { end: anchor.end } : {}),
    ...(anchor.prefix !== undefined ? { prefix: anchor.prefix } : {}),
    ...(anchor.suffix !== undefined ? { suffix: anchor.suffix } : {}),
  }));
}

export function createNote(
  input: CreateNoteInput,
  existingNotes: NoteEntity[] = [],
): NoteMutationResult {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const createdDate = new Date(createdAt);
  const existingSlugs = existingNotes.flatMap((n) => [n.id, n.path]);
  const slug = buildNoteSlug(input.title, existingSlugs, createdDate);
  const id = noteIdFromSlug(slug);
  const path = noteFilePathFromSlug(slug);
  const anchors = sanitizeAnchors(input.anchors);

  const data: Record<string, unknown> = {
    id,
    author: input.author.trim() || "eric",
    created_at: createdAt,
    anchors,
    kind: input.kind,
    status: "open",
    replies: [],
    ...(input.suggestion
      ? {
          proposed_text: input.suggestion.proposed_text,
          reason: input.suggestion.reason,
          ...(input.suggestion.severity ? { severity: input.suggestion.severity } : {}),
        }
      : {}),
  };
  assertValidNoteData(data);

  const body = input.body.startsWith("\n") ? input.body : `\n${input.body}`;
  const draftNote: NoteEntity = {
    id,
    path,
    author: String(data.author),
    created_at: createdAt,
    kind: input.kind,
    status: "open",
    anchors,
    replies: [],
    body,
    data,
    rawContent: "",
  };

  const file = serializeNoteFile(draftNote, data, body);
  return {
    note: { ...draftNote, rawContent: file.content },
    file,
  };
}

export interface NoteHistoryEntry {
  text: string;
  edited_at: string;
  edited_by: string;
}

/** Earlier versions of a note body, oldest first. Notes written before editing existed have none. */
export function readNoteHistory(note: NoteEntity): NoteHistoryEntry[] {
  if (!Array.isArray(note.data.history)) return [];
  return note.data.history.filter(
    (entry): entry is NoteHistoryEntry =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof entry.text === "string" &&
      typeof entry.edited_at === "string" &&
      typeof entry.edited_by === "string",
  );
}

export interface EditNoteBodyInput {
  author: string;
  body: string;
  editedAt?: string;
}

/**
 * Replaces a note's body when the editor is its author, appending the previous body
 * to the append-only `history` list in the frontmatter.
 */
export function editNoteBody(note: NoteEntity, input: EditNoteBodyInput): NoteMutationResult {
  const author = input.author.trim() || "eric";
  if (note.author !== author) {
    throw new Error("Only the note's author can edit it.");
  }
  const trimmedBody = input.body.trim();
  if (!trimmedBody) {
    throw new Error("Note text cannot be empty.");
  }
  if (trimmedBody === note.body.trim()) {
    return { note, file: { path: note.path, content: note.rawContent } };
  }

  const editedAt = input.editedAt ?? new Date().toISOString();
  const history: NoteHistoryEntry[] = [
    ...readNoteHistory(note),
    { text: note.body.trim(), edited_at: editedAt, edited_by: author },
  ];
  const nextData = clearReadByExcept({ ...note.data, history }, author);
  assertValidNoteData(nextData);

  const body = `\n${trimmedBody}\n`;
  const file = serializeNoteFile(note, nextData, body);
  return {
    note: { ...note, body, data: nextData, rawContent: file.content },
    file,
  };
}

export function replyToNote(note: NoteEntity, input: ReplyNoteInput): NoteMutationResult {
  const trimmedBody = input.body.trim();
  if (!trimmedBody) {
    throw new Error("Reply body cannot be empty.");
  }

  const reply: NoteReply = {
    author: input.author.trim() || "eric",
    created_at: input.createdAt ?? new Date().toISOString(),
    body: trimmedBody,
  };
  const nextReplies = [...note.replies, reply];
  const nextData = clearReadByExcept(
    {
      ...note.data,
      replies: nextReplies,
    },
    reply.author,
  );
  assertValidNoteData(nextData);

  const file = serializeNoteFile(note, nextData);
  return {
    note: {
      ...note,
      replies: nextReplies,
      data: nextData,
      rawContent: file.content,
    },
    file,
  };
}

export function setNoteStatus(
  note: NoteEntity,
  status: NoteStatus,
  options: SetNoteStatusOptions = {},
): NoteMutationResult {
  const nextData: Record<string, unknown> = {
    ...note.data,
    status,
  };

  if (status === "resolved" && options.resolvedByChangeSet) {
    nextData.resolved_by_change_set = options.resolvedByChangeSet;
  }
  if (status === "resolved") {
    if (options.resolution) nextData.resolution = options.resolution;
    if (options.resolvedBy) nextData.resolved_by = options.resolvedBy;
  } else if (status === "open") {
    delete nextData.resolved_by_change_set;
    delete nextData.resolution;
    delete nextData.resolved_by;
  }
  assertValidNoteData(nextData);

  const file = serializeNoteFile(note, nextData);
  const nextResolvedBy =
    typeof nextData.resolved_by_change_set === "string"
      ? nextData.resolved_by_change_set
      : undefined;

  return {
    note: {
      ...note,
      status,
      ...(nextResolvedBy ? { resolved_by_change_set: nextResolvedBy } : { resolved_by_change_set: undefined }),
      data: nextData,
      rawContent: file.content,
    },
    file,
  };
}

export function updateNoteAnchorPath(
  note: NoteEntity,
  anchorIndex: number,
  nextFieldPath: string,
): NoteMutationResult {
  if (anchorIndex < 0 || anchorIndex >= note.anchors.length) {
    throw new Error(`Anchor index ${anchorIndex} out of bounds for ${note.id}`);
  }

  const nextAnchors = note.anchors.map((anchor, idx) =>
    idx === anchorIndex ? { ...anchor, field_path: nextFieldPath } : { ...anchor },
  );
  const nextData: Record<string, unknown> = {
    ...note.data,
    anchors: sanitizeAnchors(nextAnchors),
  };
  assertValidNoteData(nextData);

  const file = serializeNoteFile(note, nextData);
  return {
    note: {
      ...note,
      anchors: nextAnchors,
      data: nextData,
      rawContent: file.content,
    },
    file,
  };
}
