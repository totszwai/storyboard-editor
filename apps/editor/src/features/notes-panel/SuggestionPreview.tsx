import type { NoteEntity, StoryIndex } from "@storyboard-editor/repo";
import { evaluateSuggestion, getSuggestionAnchor, getSuggestionProposedText } from "@storyboard-editor/notes";

export function SuggestionDiff({ note, quote }: { note: NoteEntity; quote: string }) {
  const proposed = getSuggestionProposedText(note);
  return (
    <div className="suggestion-diff">
      <del className="suggestion-original">{quote}</del>{" "}
      {proposed ? <ins className="suggestion-proposed">{proposed}</ins> : <em>(delete)</em>}
    </div>
  );
}

export function SuggestionChips({ note, isStale }: { note: NoteEntity; isStale: boolean }) {
  const reason = typeof note.data.reason === "string" ? note.data.reason : "other";
  const severity = typeof note.data.severity === "string" ? note.data.severity : undefined;
  return (
    <>
      <span className="badge badge-suggestion">{reason}</span>
      {severity && <span className="badge">{severity}</span>}
      {isStale && <span className="badge badge-err">stale</span>}
    </>
  );
}

export function PanelSuggestion({
  note,
  index,
  onAccept,
  onReject,
}: {
  note: NoteEntity;
  index: StoryIndex;
  onAccept?: (note: NoteEntity) => void;
  onReject?: (note: NoteEntity, reply?: string) => void;
}) {
  const { match } = evaluateSuggestion(note, index);
  const isStale = match.status === "stale";
  const staleReason = match.status === "stale" ? match.reason : undefined;
  const staleMessage = "Stale: " + (staleReason ?? "the quoted text changed") + ". It cannot be applied.";

  return (
    <div className="suggestion-review">
      <div className="suggestion-card-meta">
        <SuggestionChips note={note} isStale={isStale} />
      </div>
      <SuggestionDiff note={note} quote={getSuggestionAnchor(note)?.quote ?? ""} />
      {isStale && <div className="note-orphan-reason">{staleMessage}</div>}
      {onAccept && onReject && (
        <div className="suggestion-actions">
          {/* The wrapper keeps the tooltip visible because disabled buttons ignore hover. */}
          <span title={isStale ? staleMessage : undefined}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              disabled={isStale}
              onClick={() => onAccept(note)}
            >
              Accept
            </button>
          </span>
          <button type="button" className="btn btn-xs" onClick={() => onReject(note)}>
            Reject
          </button>
        </div>
      )}
    </div>
  );
}
