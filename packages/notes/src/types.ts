import type { NoteAnchor, NoteEntity, NoteReply } from "@storyboard-editor/repo";

export type NoteKind = "review" | "question" | "idea" | "decision" | "suggestion";
export type NoteStatus = "open" | "resolved" | "wontfix";

export const NOTE_KINDS: readonly NoteKind[] = ["review", "question", "idea", "decision", "suggestion"];

export type SuggestionReason =
  | "typo"
  | "grammar"
  | "punctuation"
  | "clarity"
  | "pacing"
  | "voice"
  | "continuity"
  | "other";
export type SuggestionSeverity = "low" | "medium" | "high";
export type SuggestionResolution = "accepted" | "rejected";

export const SUGGESTION_REASONS: readonly SuggestionReason[] = [
  "typo",
  "grammar",
  "punctuation",
  "clarity",
  "pacing",
  "voice",
  "continuity",
  "other",
];
export const SUGGESTION_SEVERITIES: readonly SuggestionSeverity[] = ["low", "medium", "high"];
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
  proposed_text?: string;
  reason?: SuggestionReason;
  severity?: SuggestionSeverity;
  resolution?: SuggestionResolution;
  resolved_by?: string;
  history?: { text: string; edited_at: string; edited_by: string }[];
}

export interface SuggestionFields {
  proposed_text: string;
  reason: SuggestionReason;
  severity?: SuggestionSeverity;
}

export interface CreateNoteInput {
  title: string;
  author: string;
  kind: NoteKind;
  anchors: NoteAnchor[];
  body: string;
  createdAt?: string;
  suggestion?: SuggestionFields;
}

export interface ReplyNoteInput {
  author: string;
  body: string;
  createdAt?: string;
  suggestion?: SuggestionFields;
}

export interface SetNoteStatusOptions {
  resolvedByChangeSet?: string;
  resolution?: SuggestionResolution;
  resolvedBy?: string;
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
