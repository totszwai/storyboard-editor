import { useState } from "react";
import { readNoteHistory } from "@storyboard-editor/notes";
import type { NoteEntity } from "@storyboard-editor/repo";

function formatShortTime(iso: string): string {
  if (!iso) return "";
  return iso.replace("T", " ").slice(0, 16);
}

/** True when the current app author wrote the note, so they may edit its text. */
export function isNoteAuthor(note: NoteEntity, author: string): boolean {
  return note.author === (author.trim() || "eric");
}

/** "edited <time>" marker that expands to the earlier versions of the note text. */
export function NoteEditedHistory({ note }: { note: NoteEntity }) {
  const history = readNoteHistory(note);
  if (history.length === 0) return null;
  const lastEdited = history[history.length - 1]!;
  return (
    <details className="note-edited">
      <summary className="note-meta" title="Show earlier versions">
        edited {formatShortTime(lastEdited.edited_at)}
      </summary>
      <ol className="note-history-list">
        {history.map((entry, index) => (
          <li key={index}>
            <span className="note-meta">
              replaced {formatShortTime(entry.edited_at)} by {entry.edited_by}
            </span>
            <div className="note-body">{entry.text}</div>
          </li>
        ))}
      </ol>
    </details>
  );
}

export interface NoteEditButtonProps {
  note: NoteEntity;
  author: string;
  onEditNote: (note: NoteEntity, body: string) => void;
}

/** Edit button for the note author, which swaps the note text for a textarea while editing. */
export function NoteEditControls({ note, author, onEditNote }: NoteEditButtonProps) {
  const [draft, setDraft] = useState<string | null>(null);
  if (!isNoteAuthor(note, author)) return null;

  if (draft === null) {
    return (
      <button type="button" className="btn btn-xs" onClick={() => setDraft(note.body.trim())}>
        Edit
      </button>
    );
  }

  function save() {
    if (draft === null || !draft.trim()) return;
    if (draft.trim() !== note.body.trim()) onEditNote(note, draft.trim());
    setDraft(null);
  }

  return (
    <div className="note-edit-box">
      <textarea
        className="field-input field-textarea"
        rows={3}
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="note-composer-actions">
        <button type="button" className="btn btn-primary btn-xs" disabled={!draft.trim()} onClick={save}>
          Save
        </button>
        <button type="button" className="btn btn-xs" onClick={() => setDraft(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
