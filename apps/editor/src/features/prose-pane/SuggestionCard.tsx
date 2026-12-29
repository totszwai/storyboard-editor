import { useState } from "react";
import { NoteReplyInput } from "../notes-panel/NoteReplyInput.js";
import type { NoteEntity } from "@storyboard-editor/repo";
import { getSuggestionProposedText } from "@storyboard-editor/notes";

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
  const reason = typeof note.data.reason === "string" ? note.data.reason : "other";
  const severity = typeof note.data.severity === "string" ? note.data.severity : undefined;
  const proposed = getSuggestionProposedText(note);

  return (
    <div className="suggestion-card" role="dialog" aria-label={"Suggestion from " + note.author}>
      <div className="suggestion-card-meta">
        <span className="badge badge-suggestion">{reason}</span>
        {severity && <span className="badge">{severity}</span>}
        {isStale && <span className="badge badge-err">stale</span>}
        <span className="note-meta">suggested by {note.author}</span>
        {onClose && (
          <button type="button" className="btn btn-xs" style={{ marginLeft: "auto" }} onClick={onClose}>
            Close
          </button>
        )}
      </div>
      <div className="suggestion-diff">
        <del className="suggestion-original">{quote}</del>{" "}
        {proposed ? <ins className="suggestion-proposed">{proposed}</ins> : <em>(delete)</em>}
      </div>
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
