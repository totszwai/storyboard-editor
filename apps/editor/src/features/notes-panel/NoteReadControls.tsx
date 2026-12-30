import { useState } from "react";
import {
  isNoteReadBy,
  notePreview,
  shouldCollapseNote,
} from "@storyboard-editor/notes";
import type { NoteEntity } from "@storyboard-editor/repo";

/** Tracks which read notes the user clicked open (session-only view state). */
export function useExpandedReadNotes() {
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  function setExpanded(noteId: string, expanded: boolean) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (expanded) next.add(noteId);
      else next.delete(noteId);
      return next;
    });
  }
  return { expandedIds, setExpanded };
}

export interface NoteReadProps {
  reader: string;
  expandedIds: ReadonlySet<string>;
  onSetExpanded: (noteId: string, expanded: boolean) => void;
  onSetNoteRead: (note: NoteEntity, read: boolean) => void;
}

export function CollapsedNoteLine({
  note,
  onSetExpanded,
}: {
  note: NoteEntity;
  onSetExpanded: (noteId: string, expanded: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="note-collapsed-line"
      title={note.status === "resolved" ? "Resolved. Click to expand." : "Read. Click to expand."}
      onClick={() => onSetExpanded(note.id, true)}
    >
      <span className="note-meta">{note.author}</span>
      <span className="badge">{note.kind}</span>
      <span className="note-collapsed-preview">{notePreview(note.body)}</span>
    </button>
  );
}

export function NoteReadButton({
  note,
  reader,
  onSetExpanded,
  onSetNoteRead,
}: {
  note: NoteEntity;
  reader: string;
  onSetExpanded: (noteId: string, expanded: boolean) => void;
  onSetNoteRead: (note: NoteEntity, read: boolean) => void;
}) {
  const isRead = isNoteReadBy(note, reader);
  return (
    <button
      type="button"
      className="btn btn-xs"
      title={isRead ? `Mark unread for ${reader}` : `Mark read for ${reader} (collapses the note)`}
      onClick={() => {
        onSetNoteRead(note, !isRead);
        onSetExpanded(note.id, false);
      }}
    >
      {isRead ? "Unread" : "Read"}
    </button>
  );
}

export { shouldCollapseNote };
