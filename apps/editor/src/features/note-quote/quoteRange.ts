import type { NoteEntity } from "@storyboard-editor/repo";

export interface QuoteRange {
  start: number;
  end: number;
}

/**
 * Locates a note's quote by exact text in the visible prose. When the quote occurs
 * more than once, the occurrence at the anchor's stored start offset wins (tried both
 * as a visible-prose offset and as a full-prose offset shifted by proseStart).
 */
export function findQuoteRange(
  text: string,
  quote: string,
  anchorStart?: number,
  proseStart = 0,
): QuoteRange | null {
  if (!quote) return null;
  const first = text.indexOf(quote);
  if (first < 0) return null;
  if (anchorStart !== undefined && text.indexOf(quote, first + 1) >= 0) {
    for (const candidate of [anchorStart, anchorStart - proseStart]) {
      if (candidate >= 0 && text.startsWith(quote, candidate)) {
        return { start: candidate, end: candidate + quote.length };
      }
    }
  }
  return { start: first, end: first + quote.length };
}

/** The note's body-quote anchor on this entity, if it has one. */
export function bodyQuoteAnchor(note: NoteEntity, entityId: string) {
  return note.anchors.find(
    (anchor) => anchor.entity_id === entityId && anchor.field_path === "body" && Boolean(anchor.quote),
  );
}

/** Range of the note's body quote in the visible prose, or null when it has none or it is stale. */
export function locateNoteQuote(
  note: NoteEntity,
  entityId: string,
  text: string,
  proseStart = 0,
): QuoteRange | null {
  const anchor = bodyQuoteAnchor(note, entityId);
  if (!anchor?.quote) return null;
  return findQuoteRange(text, anchor.quote, anchor.start, proseStart);
}
