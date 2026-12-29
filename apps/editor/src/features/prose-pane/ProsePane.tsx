import { useMemo, useState } from "react";
import {
  resolveChapterDraftPath,
  resolveSceneProse,
  type NoteEntity,
  type StoryEntity,
  type StoryIndex,
} from "@storyboard-editor/repo";
import type { NoteAnchorResolution } from "@storyboard-editor/notes";

export interface ProsePaneProps {
  entity: StoryEntity;
  index: StoryIndex;
  proseNotes?: NoteEntity[];
  resolutions?: Map<string, NoteAnchorResolution>;
  onNavigateId: (typedId: string) => void;
  onChangeSceneProse: (sourcePath: string, isExternal: boolean, nextText: string) => void;
  onChangeEntityBody: (nextBody: string) => void;
  onAddProseNote?: (quote?: string) => void;
  onSelectNote?: (noteId: string) => void;
}

interface HighlightSegment {
  text: string;
  noteId?: string;
  isOpen?: boolean;
}

function buildHighlightSegments(
  text: string,
  ranges: { start: number; end: number; noteId: string; isOpen: boolean }[],
): HighlightSegment[] {
  if (ranges.length === 0) return [{ text }];
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const segments: HighlightSegment[] = [];
  let cursor = 0;

  for (const r of sorted) {
    if (r.start < cursor) continue;
    if (r.start > cursor) {
      segments.push({ text: text.slice(cursor, r.start) });
    }
    segments.push({
      text: text.slice(r.start, r.end),
      noteId: r.noteId,
      isOpen: r.isOpen,
    });
    cursor = r.end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor) });
  }
  return segments;
}

function ProseMarginStrip({
  entityId,
  proseNotes,
  resolutions,
  onSelectNote,
}: {
  entityId: string;
  proseNotes: NoteEntity[];
  resolutions?: Map<string, NoteAnchorResolution>;
  onSelectNote?: (noteId: string) => void;
}) {
  if (proseNotes.length === 0) return null;
  return (
    <div className="prose-margin-strip">
      <div className="prose-margin-title">Prose Notes ({proseNotes.length})</div>
      {proseNotes.map((note) => {
        const res = resolutions?.get(note.id);
        const bodyAnchor = res?.anchors.find(
          (a) => a.anchor.entity_id === entityId && a.anchor.field_path === "body",
        );
        const rawAnchor = note.anchors.find(
          (a) => a.entity_id === entityId && a.field_path === "body",
        );
        const quote = bodyAnchor?.anchor.quote ?? rawAnchor?.quote;
        const isOrphaned = bodyAnchor?.status === "orphaned";

        return (
          <button
            key={note.id}
            type="button"
            className={`prose-margin-card ${isOrphaned ? "prose-margin-orphaned" : ""}`}
            onClick={() => onSelectNote?.(note.id)}
          >
            <div className="prose-margin-meta">
              <span className={`badge ${note.status === "open" ? "badge-note" : "badge-ok"}`}>
                {note.status}
              </span>
              <span className="badge">{note.kind}</span>
              {isOrphaned && <span className="badge badge-err">orphaned</span>}
              <span className="note-meta">{note.author}</span>
            </div>
            {quote && (
              <div className="prose-margin-quote">
                &ldquo;{quote.length > 72 ? `${quote.slice(0, 72)}…` : quote}&rdquo;
              </div>
            )}
            <div className="prose-margin-excerpt">{note.body.trim().slice(0, 90)}</div>
          </button>
        );
      })}
    </div>
  );
}

export function ProsePane({
  entity,
  index,
  proseNotes = [],
  resolutions,
  onNavigateId,
  onChangeSceneProse,
  onChangeEntityBody,
  onAddProseNote,
  onSelectNote,
}: ProsePaneProps) {
  const [selectedQuote, setSelectedQuote] = useState("");
  const [showHighlights, setShowHighlights] = useState(false);

  const highlightRanges = useMemo(() => {
    const out: { start: number; end: number; noteId: string; isOpen: boolean }[] = [];
    for (const note of proseNotes) {
      const res = resolutions?.get(note.id);
      if (!res) continue;
      for (const a of res.anchors) {
        if (
          a.anchor.entity_id === entity.id &&
          a.anchor.field_path === "body" &&
          a.matchedQuoteStart !== undefined &&
          a.matchedQuoteEnd !== undefined
        ) {
          out.push({
            start: a.matchedQuoteStart,
            end: a.matchedQuoteEnd,
            noteId: note.id,
            isOpen: note.status === "open",
          });
        }
      }
    }
    return out;
  }, [proseNotes, resolutions, entity.id]);

  function handleSelectionChange(el: HTMLTextAreaElement) {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end > start) {
      const slice = el.value.slice(start, end).trim();
      setSelectedQuote(slice);
    } else {
      setSelectedQuote("");
    }
  }

  function renderProseToolbar(canHighlight: boolean) {
    return (
      <div className="prose-toolbar">
        {onAddProseNote && (
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => {
              onAddProseNote(selectedQuote || undefined);
              setSelectedQuote("");
            }}
          >
            {selectedQuote ? "+ Note on selection" : "+ Add prose note"}
          </button>
        )}
        {selectedQuote && (
          <span className="entity-path" title={selectedQuote}>
            Selected: &ldquo;
            {selectedQuote.length > 40 ? `${selectedQuote.slice(0, 40)}…` : selectedQuote}&rdquo;
          </span>
        )}
        {canHighlight && highlightRanges.length > 0 && (
          <button
            type="button"
            className={`btn btn-xs ${showHighlights ? "btn-active" : ""}`}
            style={{ marginLeft: "auto" }}
            onClick={() => setShowHighlights((prev) => !prev)}
          >
            {showHighlights ? "Edit prose" : `View highlights (${highlightRanges.length})`}
          </button>
        )}
      </div>
    );
  }

  if (entity.kind === "scene") {
    const resolved = resolveSceneProse(entity, index);
    const isExternal = resolved.sourcePath !== entity.path;
    const segments = showHighlights ? buildHighlightSegments(resolved.prose, highlightRanges) : [];

    return (
      <div className="pane-scroll">
        <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
          <span className="entity-path">{resolved.sourcePath}</span>
          <span className="badge">{isExternal ? "external prose_file" : "inline body"}</span>
        </div>

        {resolved.narration && (
          <div className="narration-box">
            <strong>Narration</strong>
            {resolved.narration.narratorVoice && (
              <div>
                Narrator:{" "}
                <button
                  type="button"
                  className="chip"
                  onClick={() => onNavigateId(resolved.narration!.narratorVoice!)}
                >
                  {resolved.narration.narratorVoice}
                </button>
              </div>
            )}
            {resolved.narration.castVoices.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <span>Cast:</span>
                {resolved.narration.castVoices.map((cv) => (
                  <span key={`${cv.char}:${cv.voice}`} style={{ display: "inline-flex", gap: 4 }}>
                    <button type="button" className="chip" onClick={() => onNavigateId(cv.char)}>
                      {cv.char}
                    </button>
                    <button type="button" className="chip" onClick={() => onNavigateId(cv.voice)}>
                      {cv.voice}
                    </button>
                  </span>
                ))}
              </div>
            )}
            {resolved.narration.notes && (
              <div style={{ color: "var(--muted)", fontSize: 12 }}>{resolved.narration.notes}</div>
            )}
          </div>
        )}

        {!resolved.missing && renderProseToolbar(true)}

        {resolved.missing ? (
          <div className="empty-state">Prose file "{resolved.sourcePath}" was not found in this folder.</div>
        ) : (
          <div className={`prose-layout ${proseNotes.length > 0 ? "prose-layout-with-margin" : ""}`}>
            {showHighlights ? (
              <div className="prose-body prose-highlighted">
                {segments.map((seg, idx) =>
                  seg.noteId ? (
                    <mark
                      key={idx}
                      className={`prose-mark ${seg.isOpen ? "prose-mark-open" : "prose-mark-closed"}`}
                      onClick={() => onSelectNote?.(seg.noteId!)}
                    >
                      {seg.text}
                    </mark>
                  ) : (
                    <span key={idx}>{seg.text}</span>
                  ),
                )}
              </div>
            ) : (
              <textarea
                className="prose-textarea"
                value={resolved.prose}
                placeholder="Write scene prose here..."
                onSelect={(e) => handleSelectionChange(e.currentTarget)}
                onKeyUp={(e) => handleSelectionChange(e.currentTarget)}
                onMouseUp={(e) => handleSelectionChange(e.currentTarget)}
                onChange={(e) => onChangeSceneProse(resolved.sourcePath, isExternal, e.target.value)}
              />
            )}
            <ProseMarginStrip
              entityId={entity.id}
              proseNotes={proseNotes}
              resolutions={resolutions}
              onSelectNote={onSelectNote}
            />
          </div>
        )}
      </div>
    );
  }

  if (entity.kind === "chapter") {
    const draftPath = resolveChapterDraftPath(entity);
    const draftFile = index.files.get(draftPath);
    const draft = draftFile ? { file: draftFile } : null;
    return (
      <div className="pane-scroll">
        {draft ? (
          <>
            <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
              <span className="entity-path">{draft.file.path}</span>
              <span className="badge badge-generated">GENERATED — read-only</span>
            </div>
            <div className="prose-body">{draft.file.content}</div>
          </>
        ) : (
          <div className="empty-state">
            No draft.md yet. Reorder or add scenes to generate it automatically.
          </div>
        )}
      </div>
    );
  }

  if (entity.isJson) {
    return <div className="pane-scroll empty-state">JSON files have no markdown prose body.</div>;
  }

  const segments = showHighlights ? buildHighlightSegments(entity.body, highlightRanges) : [];

  return (
    <div className="pane-scroll">
      {renderProseToolbar(true)}
      <div className={`prose-layout ${proseNotes.length > 0 ? "prose-layout-with-margin" : ""}`}>
        {showHighlights ? (
          <div className="prose-body prose-highlighted">
            {segments.map((seg, idx) =>
              seg.noteId ? (
                <mark
                  key={idx}
                  className={`prose-mark ${seg.isOpen ? "prose-mark-open" : "prose-mark-closed"}`}
                  onClick={() => onSelectNote?.(seg.noteId!)}
                >
                  {seg.text}
                </mark>
              ) : (
                <span key={idx}>{seg.text}</span>
              ),
            )}
          </div>
        ) : (
          <textarea
            className="prose-textarea"
            value={entity.body}
            placeholder="Write markdown notes..."
            onSelect={(e) => handleSelectionChange(e.currentTarget)}
            onKeyUp={(e) => handleSelectionChange(e.currentTarget)}
            onMouseUp={(e) => handleSelectionChange(e.currentTarget)}
            onChange={(e) => onChangeEntityBody(e.target.value)}
          />
        )}
        <ProseMarginStrip
          entityId={entity.id}
          proseNotes={proseNotes}
          resolutions={resolutions}
          onSelectNote={onSelectNote}
        />
      </div>
    </div>
  );
}
