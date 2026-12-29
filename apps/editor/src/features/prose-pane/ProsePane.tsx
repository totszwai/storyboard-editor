import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveChapterDraftPath,
  resolveSceneProse,
  type NoteEntity,
  type StoryEntity,
  type StoryIndex,
} from "@storyboard-editor/repo";
import type { NoteAnchorResolution } from "@storyboard-editor/notes";
import {
  buildCastHints,
  DEFAULT_TTS_SETTINGS,
  extractSelectionSentences,
  findSentenceIndexAtCaret,
  splitIntoSentences,
  type TtsSettings,
} from "@storyboard-editor/tts";
import { ReadAloudPlayer, readAloudButtonAction, type PlaybackState } from "../read-aloud/audioPlayer.js";
import { getSharedKokoroEngine } from "../read-aloud/kokoroEngine.js";
import { ReadAloudBar } from "../read-aloud/ReadAloudBar.js";
import { SceneMetadataCard } from "./SceneMetadataCard.js";
import { parseSceneMetadata, replaceProseAfterMetadata } from "./sceneMetadata.js";

export interface ProsePaneProps {
  entity: StoryEntity;
  index: StoryIndex;
  proseNotes?: NoteEntity[];
  resolutions?: Map<string, NoteAnchorResolution>;
  ttsSettings?: TtsSettings;
  onChangeTtsSettings?: (next: TtsSettings) => void;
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
  isReading?: boolean;
}

function buildHighlightSegments(
  text: string,
  noteRanges: { start: number; end: number; noteId: string; isOpen: boolean }[],
  readingRange?: { start: number; end: number } | null,
): HighlightSegment[] {
  const combined: {
    start: number;
    end: number;
    noteId?: string;
    isOpen?: boolean;
    isReading?: boolean;
  }[] = [];

  if (readingRange && readingRange.end > readingRange.start) {
    combined.push({ start: readingRange.start, end: readingRange.end, isReading: true });
  }
  for (const nr of noteRanges) {
    if (readingRange && nr.start < readingRange.end && nr.end > readingRange.start) continue;
    combined.push(nr);
  }

  if (combined.length === 0) return [{ text }];
  const sorted = [...combined].sort((a, b) => a.start - b.start);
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
      isReading: r.isReading,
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
  ttsSettings = DEFAULT_TTS_SETTINGS,
  onChangeTtsSettings,
  onNavigateId,
  onChangeSceneProse,
  onChangeEntityBody,
  onAddProseNote,
  onSelectNote,
}: ProsePaneProps) {
  const [selectedQuote, setSelectedQuote] = useState("");
  const [showHighlights, setShowHighlights] = useState(false);
  const caretRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeReadingRef = useRef<HTMLElement | null>(null);
  const playerRef = useRef<ReadAloudPlayer | null>(null);
  const [playback, setPlayback] = useState<PlaybackState>({
    status: "idle",
    currentIndex: -1,
    total: 0,
    activeSentence: null,
    error: null,
    progress: { status: "idle" },
  });

  useEffect(() => {
    const player = new ReadAloudPlayer(getSharedKokoroEngine());
    playerRef.current = player;
    const unsub = player.subscribe(setPlayback);
    return () => {
      unsub();
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  // Stop playback cleanly whenever the user switches tabs/entities.
  useEffect(() => {
    playerRef.current?.stop();
    caretRef.current = { start: 0, end: 0 };
    setSelectedQuote("");
  }, [entity.id, entity.path]);

  // Auto-scroll to keep the currently read sentence visible.
  useEffect(() => {
    if (playback.activeSentence && activeReadingRef.current) {
      activeReadingRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [playback.activeSentence?.start, playback.activeSentence?.end]);

  const resolvedScene = useMemo(
    () => (entity.kind === "scene" ? resolveSceneProse(entity, index) : null),
    [entity, index],
  );

  // Scenes may carry frontmatter fields or a plain header block before the prose; both stay out of view and read-aloud.
  const sceneMetadata = useMemo(
    () =>
      entity.kind === "scene" && resolvedScene && !resolvedScene.missing
        ? parseSceneMetadata(resolvedScene.prose, entity.data)
        : null,
    [entity, resolvedScene],
  );
  const sceneProseStart = sceneMetadata?.proseStart ?? 0;
  const visibleSceneProse = resolvedScene ? resolvedScene.prose.slice(sceneProseStart) : "";

  const readableProse = useMemo(() => {
    if (entity.kind === "scene") return resolvedScene && !resolvedScene.missing ? resolvedScene.prose.slice(sceneProseStart) : "";
    if (entity.kind === "chapter" || entity.isJson) return "";
    return entity.body;
  }, [entity, resolvedScene, sceneProseStart]);

  const castHints = useMemo(() => {
    const castIds = resolvedScene?.narration?.castVoices.map((cv) => cv.char) ?? [];
    if (castIds.length === 0) return undefined;
    const titles = new Map<string, string>();
    for (const id of castIds) {
      const target = index.entitiesById.get(id);
      if (target?.title) titles.set(id, target.title);
    }
    return buildCastHints(castIds, titles);
  }, [resolvedScene, index]);

  const handlePlayOrPause = useCallback(() => {
    const player = playerRef.current;
    if (!player || !ttsSettings.enabled || !readableProse.trim()) return;
    const st = player.getState();
    const action = readAloudButtonAction(st.status);
    if (action === "pause") {
      void player.pause();
      return;
    }
    if (action === "resume") {
      void player.resume();
      return;
    }
    // Still generating: a second click must not pause and suspend the audio.
    if (action === "wait") return;

    const liveEl = textareaRef.current;
    const start = liveEl ? (liveEl.selectionStart ?? caretRef.current.start) : caretRef.current.start;
    const end = liveEl ? (liveEl.selectionEnd ?? caretRef.current.end) : caretRef.current.end;
    caretRef.current = { start, end };
    const hasSelection = end > start;
    const sentences = hasSelection
      ? extractSelectionSentences(readableProse, start, end, castHints)
      : splitIntoSentences(readableProse, castHints);
    if (sentences.length === 0) return;

    const startIndex = hasSelection ? 0 : findSentenceIndexAtCaret(sentences, start);
    void player.play({
      sentences,
      startIndex,
      narratorVoice: ttsSettings.narratorVoice,
      characterVoices: ttsSettings.characterVoices,
      speed: ttsSettings.speed,
    });
  }, [readableProse, castHints, ttsSettings]);

  // Alt+P shortcut to toggle read-aloud from caret.
  useEffect(() => {
    if (!ttsSettings.enabled || !readableProse) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        handlePlayOrPause();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ttsSettings.enabled, readableProse, handlePlayOrPause]);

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
            start: Math.max(0, a.matchedQuoteStart - sceneProseStart),
            end: a.matchedQuoteEnd - sceneProseStart,
            noteId: note.id,
            isOpen: note.status === "open",
          });
        }
      }
    }
    return out.filter((range) => range.end > 0);
  }, [proseNotes, resolutions, entity.id, sceneProseStart]);

  function handleSelectionChange(el: HTMLTextAreaElement) {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    caretRef.current = { start, end };
    if (end > start) {
      const slice = el.value.slice(start, end).trim();
      setSelectedQuote(slice);
    } else {
      setSelectedQuote("");
    }
  }

  function handleChangeSpeed(nextSpeed: number) {
    playerRef.current?.setSpeed(nextSpeed);
    onChangeTtsSettings?.({ ...ttsSettings, speed: nextSpeed });
  }

  const isReadingActive =
    playback.activeSentence !== null &&
    (playback.status === "playing" ||
      playback.status === "paused" ||
      playback.status === "loading");

  function renderHighlightedProse(text: string) {
    const readingRange = isReadingActive && playback.activeSentence
      ? { start: playback.activeSentence.start, end: playback.activeSentence.end }
      : null;
    const segments = buildHighlightSegments(
      text,
      showHighlights ? highlightRanges : [],
      readingRange,
    );
    return (
      <div className="prose-body prose-highlighted">
        {segments.map((seg, idx) => {
          if (seg.isReading) {
            return (
              <mark
                key={idx}
                ref={activeReadingRef}
                className="prose-mark prose-mark-reading"
              >
                {seg.text}
              </mark>
            );
          }
          if (seg.noteId) {
            return (
              <mark
                key={idx}
                className={`prose-mark ${seg.isOpen ? "prose-mark-open" : "prose-mark-closed"}`}
                onClick={() => onSelectNote?.(seg.noteId!)}
              >
                {seg.text}
              </mark>
            );
          }
          return <span key={idx}>{seg.text}</span>;
        })}
      </div>
    );
  }

  function renderProseToolbar(canHighlight: boolean) {
    return (
      <div className="prose-toolbar">
        {ttsSettings.enabled && (
          <ReadAloudBar
            playback={playback}
            speed={ttsSettings.speed}
            disabled={!readableProse.trim()}
            hasSelection={Boolean(selectedQuote)}
            onPlayOrPause={handlePlayOrPause}
            onStop={() => playerRef.current?.stop()}
            onSkipPrev={() => playerRef.current?.skip(-1)}
            onSkipNext={() => playerRef.current?.skip(1)}
            onChangeSpeed={handleChangeSpeed}
          />
        )}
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
        {canHighlight && highlightRanges.length > 0 && !isReadingActive && (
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

  if (entity.kind === "scene" && resolvedScene) {
    const isExternal = resolvedScene.sourcePath !== entity.path;

    return (
      <div className="pane-scroll">
        <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
          <span className="entity-path">{resolvedScene.sourcePath}</span>
          <span className="badge">{isExternal ? "external prose_file" : "inline body"}</span>
        </div>

        {sceneMetadata?.metadata && (
          <SceneMetadataCard
            metadata={sceneMetadata.metadata}
            resolveLabel={(id) => index.entitiesById.get(id)?.title}
          />
        )}

        {resolvedScene.narration && (
          <div className="narration-box">
            <strong>Narration</strong>
            {resolvedScene.narration.narratorVoice && (
              <div>
                Narrator:{" "}
                <button
                  type="button"
                  className="chip"
                  onClick={() => onNavigateId(resolvedScene.narration!.narratorVoice!)}
                >
                  {resolvedScene.narration.narratorVoice}
                </button>
              </div>
            )}
            {resolvedScene.narration.castVoices.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <span>Cast:</span>
                {resolvedScene.narration.castVoices.map((cv) => (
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
            {resolvedScene.narration.notes && (
              <div style={{ color: "var(--muted)", fontSize: 12 }}>{resolvedScene.narration.notes}</div>
            )}
          </div>
        )}

        {!resolvedScene.missing && renderProseToolbar(true)}

        {resolvedScene.missing ? (
          <div className="empty-state">Prose file "{resolvedScene.sourcePath}" was not found in this folder.</div>
        ) : (
          <div className={`prose-layout ${proseNotes.length > 0 ? "prose-layout-with-margin" : ""}`}>
            {showHighlights || isReadingActive ? (
              renderHighlightedProse(visibleSceneProse)
            ) : (
              <textarea
                ref={textareaRef}
                className="prose-textarea"
                value={visibleSceneProse}
                placeholder="Write scene prose here..."
                onSelect={(e) => handleSelectionChange(e.currentTarget)}
                onKeyUp={(e) => handleSelectionChange(e.currentTarget)}
                onMouseUp={(e) => handleSelectionChange(e.currentTarget)}
                onChange={(e) => {
                  playerRef.current?.stop();
                  onChangeSceneProse(
                    resolvedScene.sourcePath,
                    isExternal,
                    replaceProseAfterMetadata(resolvedScene.prose, sceneProseStart, e.target.value),
                  );
                }}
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

  return (
    <div className="pane-scroll">
      {renderProseToolbar(true)}
      <div className={`prose-layout ${proseNotes.length > 0 ? "prose-layout-with-margin" : ""}`}>
        {showHighlights || isReadingActive ? (
          renderHighlightedProse(entity.body)
        ) : (
          <textarea
            ref={textareaRef}
            className="prose-textarea"
            value={entity.body}
            placeholder="Write markdown notes..."
            onSelect={(e) => handleSelectionChange(e.currentTarget)}
            onKeyUp={(e) => handleSelectionChange(e.currentTarget)}
            onMouseUp={(e) => handleSelectionChange(e.currentTarget)}
            onChange={(e) => {
              playerRef.current?.stop();
              onChangeEntityBody(e.target.value);
            }}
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
