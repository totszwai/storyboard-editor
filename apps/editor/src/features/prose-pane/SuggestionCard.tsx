import { useState } from "react";
import { NoteReplyInput } from "../notes-panel/NoteReplyInput.js";
import type { NoteEntity } from "@storyboard-editor/repo";
import { SuggestionChips, SuggestionDiff } from "../notes-panel/SuggestionPreview.js";

export interface SuggestionCardProps {
  note: NoteEntity;
  quote: string;
  isStale: boolean;
  staleReason?: string;
  onAccept: (note: NoteEntity) => void;
  onReject: (note: NoteEntity, reply?: string) => void;
  onClose?: () => void;
}

export function SuggestionCard({ note, quote, isStale, staleReason, onAccept, onReject, onClose }: SuggestionCardProps) {
  const [reply, setReply] = useState("");
  return (
    <div className="suggestion-card" role="dialog" aria-label={"Suggestion from " + note.author}>
      <div className="suggestion-card-meta">
        <SuggestionChips note={note} isStale={isStale} />
        <span className="note-meta">suggested by {note.author}</span>
        {onClose && (
          <button type="button" className="btn btn-xs" style={{ marginLeft: "auto" }} onClick={onClose}>
            Close
          </button>
        )}
      </div>
      <SuggestionDiff note={note} quote={quote} />
      {note.body.trim() && <div className="suggestion-body">{note.body.trim()}</div>}
      {isStale && (
        <div className="note-orphan-reason">
          Stale: {staleReason ?? "the quoted text changed"}. It cannot be applied.
        </div>
      )}
      {note.status === "open" && (
        <div className="suggestion-actions">
          <NoteReplyInput
            placeholder="Optional reply on reject..."
            value={reply}
            onChange={setReply}
            onSubmit={() => onReject(note, reply.trim() || undefined)}
            submitOnEnter={false}
          />
          <button type="button" className="btn btn-xs btn-primary" disabled={isStale} onClick={() => onAccept(note)}>
            Accept
          </button>
          <button type="button" className="btn btn-xs" onClick={() => onReject(note, reply.trim() || undefined)}>
            Reject
          </button>
        </div>
      )}
    </div>
  );
}
