import type { NoteEntity, VirtualFile } from "@storyboard-editor/repo";
import { parseNoteFile, serializeNoteFile, validateNoteFrontmatter } from "./io.js";
import type { NoteMutationResult } from "./operations.js";

/** Participant ids that have marked the note as read. Missing or malformed means nobody. */
export function getNoteReadBy(note: NoteEntity): string[] {
  const raw = note.data.read_by;
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === "string" && id.length > 0);
}

export function isNoteReadBy(note: NoteEntity, participantId: string): boolean {
  return getNoteReadBy(note).includes(participantId);
}

function withReadBy(note: NoteEntity, readBy: string[]): NoteMutationResult {
  const nextData: Record<string, unknown> = { ...note.data };
  if (readBy.length > 0) nextData.read_by = readBy;
  else delete nextData.read_by;
  const issues = validateNoteFrontmatter(nextData);
  if (issues.length > 0) {
    throw new Error(
      `Invalid note frontmatter: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
    );
  }
  const file = serializeNoteFile(note, nextData);
  return { note: { ...note, data: nextData, rawContent: file.content }, file };
}

/** Adds participantId to read_by. Returns null when already read (nothing to write). */
export function markNoteRead(note: NoteEntity, participantId: string): NoteMutationResult | null {
  const id = participantId.trim();
  if (!id || isNoteReadBy(note, id)) return null;
  return withReadBy(note, [...getNoteReadBy(note), id]);
}

/** Removes participantId from read_by. Returns null when not read. */
export function markNoteUnread(note: NoteEntity, participantId: string): NoteMutationResult | null {
  const id = participantId.trim();
  if (!isNoteReadBy(note, id)) return null;
  return withReadBy(note, getNoteReadBy(note).filter((reader) => reader !== id));
}

/**
 * New activity (a reply or a body edit) makes the note unread for everyone except
 * the activity's author. Mutates and returns the frontmatter data to write.
 */
export function clearReadByExcept(
  data: Record<string, unknown>,
  activityAuthor: string,
): Record<string, unknown> {
  if (!Array.isArray(data.read_by)) return data;
  const kept = data.read_by.filter((reader) => reader === activityAuthor);
  if (kept.length > 0) data.read_by = kept;
  else delete data.read_by;
  return data;
}

/** Resolved notes count as read, so they never add to the unread count. */
export function isNoteReadOrResolved(note: NoteEntity, participantId: string): boolean {
  return isNoteReadBy(note, participantId) || note.status === "resolved";
}

/** Read and resolved notes show collapsed unless the user clicked them open. */
export function shouldCollapseNote(note: NoteEntity, participantId: string, expanded: boolean): boolean {
  if (expanded) return false;
  return isNoteReadBy(note, participantId) || note.status === "resolved";
}

/** First few words of the note body, for the collapsed one-line view. */
export function notePreview(body: string, maxWords = 8): string {
  const words = body.trim().split(/\s+/).filter(Boolean);
  const preview = words.slice(0, maxWords).join(" ");
  return words.length > maxWords ? `${preview}…` : preview;
}

/**
 * Finds notes whose markdown body changed between two versions of the repo files
 * (e.g. an agent edited the note on disk) and clears their read_by, since the
 * editor cannot tell who made that edit.
 */
export function clearReadByForEditedNoteBodies(
  previousFiles: VirtualFile[],
  currentFiles: VirtualFile[],
): VirtualFile[] {
  const previousByPath = new Map(previousFiles.map((file) => [file.path, file]));
  const updates: VirtualFile[] = [];
  for (const file of currentFiles) {
    if (!isNotePath(file.path)) continue;
    const previous = previousByPath.get(file.path);
    if (!previous || previous.content === file.content) continue;
    const before = parseNoteFile(previous).note;
    const after = parseNoteFile(file).note;
    if (!before || !after || before.body.trim() === after.body.trim()) continue;
    if (getNoteReadBy(after).length === 0) continue;
    updates.push(withReadBy(after, []).file);
  }
  return updates;
}

function isNotePath(path: string): boolean {
  return path.startsWith(".notes/") && path.endsWith(".md");
}
