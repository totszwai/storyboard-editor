import type { NoteAnchor, NoteEntity, NoteReply } from "@storyboard-editor/repo";

export type NoteKind = "review" | "question" | "idea" | "decision";
export type NoteStatus = "open" | "resolved" | "wontfix";

export const NOTE_KINDS: readonly NoteKind[] = ["review", "question", "idea", "decision"];
export const NOTE_STATUSES: readonly NoteStatus[] = ["open", "resolved", "wontfix"];

export interface NoteFrontmatter {
  id: string;
  author: string;
  created_at: string;
  anchors: NoteAnchor[];
  kind: NoteKind;
  status: NoteStatus;
  resolved_by_change_set?: string;
  replies?: NoteReply[];
}

export interface CreateNoteInput {
  title: string;
  author: string;
  kind: NoteKind;
  anchors: NoteAnchor[];
  body: string;
  createdAt?: string;
}

export interface ReplyNoteInput {
  author: string;
  body: string;
  createdAt?: string;
}

export interface SetNoteStatusOptions {
  resolvedByChangeSet?: string;
}

export type AnchorMatchStatus = "anchored" | "reanchored" | "orphaned";

export interface ResolvedNoteAnchor {
  anchorIndex: number;
  anchor: NoteAnchor;
  status: AnchorMatchStatus;
  updatedFieldPath?: string;
  matchedQuoteStart?: number;
  matchedQuoteEnd?: number;
  reason?: string;
}

export interface NoteAnchorResolution {
  noteId: string;
  anchors: ResolvedNoteAnchor[];
  isOrphaned: boolean;
  needsPathUpdate: boolean;
}

export type { NoteAnchor, NoteEntity, NoteReply };
