import { useEffect, useState } from "react";

export interface NoteQuoteFocus {
  hoveredNoteId: string | null;
  pinnedNoteId: string | null;
  /** Bumps on every pin so clicking the same note again scrolls again. */
  pinCount: number;
}

let focus: NoteQuoteFocus = { hoveredNoteId: null, pinnedNoteId: null, pinCount: 0 };
const listeners = new Set<() => void>();
const pinListeners = new Set<() => void>();

/** Runs synchronously on every note-card click (pin), e.g. to pause read-aloud auto-follow. */
export function onNoteQuotePin(listener: () => void) {
  pinListeners.add(listener);
  return () => {
    pinListeners.delete(listener);
  };
}

function updateFocus(next: Partial<NoteQuoteFocus>) {
  focus = { ...focus, ...next };
  for (const listener of listeners) listener();
}

export function hoverNoteQuote(noteId: string | null) {
  if (focus.hoveredNoteId !== noteId) updateFocus({ hoveredNoteId: noteId });
}

export function pinNoteQuote(noteId: string) {
  updateFocus({ pinnedNoteId: noteId, pinCount: focus.pinCount + 1 });
  for (const listener of pinListeners) listener();
}

export function clearPinnedNoteQuote() {
  if (focus.pinnedNoteId !== null) updateFocus({ pinnedNoteId: null });
}

/** Hovered note wins while the pointer is over a card; otherwise the pinned (clicked) note shows. */
export function useNoteQuoteFocus(): NoteQuoteFocus {
  const [snapshot, setSnapshot] = useState(focus);
  useEffect(() => {
    const listener = () => setSnapshot(focus);
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return snapshot;
}
/** Props that make a note card highlight its quote on hover and pin + scroll to it on click. */
export function noteQuoteCardProps(noteId: string) {
  return {
    onMouseEnter: () => hoverNoteQuote(noteId),
    onMouseLeave: () => hoverNoteQuote(null),
    onClick: () => pinNoteQuote(noteId),
  };
}
