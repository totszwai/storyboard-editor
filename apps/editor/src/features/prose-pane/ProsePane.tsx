import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  resolveChapterDraftPath,
  resolveSceneProse,
  type NoteEntity,
  type StoryEntity,
  type StoryIndex,
} from "@storyboard-editor/repo";
import { evaluateSuggestion, type NoteAnchorResolution } from "@storyboard-editor/notes";
import { SuggestionCard } from "./SuggestionCard.js";
import { CollapsedNoteLine, useExpandedReadNotes } from "../notes-panel/NoteReadControls.js";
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
import { useAutoFollow } from "../read-aloud/useAutoFollow.js";
import { SceneMetadataCard } from "./SceneMetadataCard.js";
import { parseSceneMetadata, replaceProseAfterMetadata } from "./sceneMetadata.js";
import {
  readProseSelection,
  restoreProseSelection,
  type ProseSelection,
} from "./proseSelection.js";
import { centeredScrollTop } from "../read-aloud/autoFollow.js";
import { currentZoomFactor } from "../text-size/textSize.js";
import { bodyQuoteAnchor, locateNoteQuote } from "../note-quote/quoteRange.js";
import {
  clearPinnedNoteQuote,
  hoverNoteQuote,
  noteQuoteCardProps,
  onNoteQuotePin,
  pinNoteQuote,
  useNoteQuoteFocus,
} from "../note-quote/noteQuoteFocus.js";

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
  onAcceptSuggestion?: (note: NoteEntity) => void;
  onRejectSuggestion?: (note: NoteEntity, reply?: string) => void;
}

interface SuggestionSpan {
  note: NoteEntity;
  start: number;
  end: number;
  quote: string;
  isStale: boolean;
  staleReason?: string;
}

interface HighlightSegment {
  text: string;
  noteId?: string;
  isOpen?: boolean;
  isReading?: boolean;
  suggestionId?: string;
  isQuoteFocus?: boolean;
}

function buildHighlightSegments(
  text: string,
  noteRanges: { start: number; end: number; noteId: string; isOpen: boolean }[],
  readingRange?: { start: number; end: number } | null,
  suggestionRanges: { start: number; end: number; suggestionId: string }[] = [],
  quoteRange?: { start: number; end: number } | null,
): HighlightSegment[] {
  const combined: {
    start: number;
    end: number;
    noteId?: string;
    isOpen?: boolean;
    isReading?: boolean;
    suggestionId?: string;
    isQuoteFocus?: boolean;
  }[] = [];

  // The focused note quote is drawn on top of every other highlight by splitting them at its edges.
  if (quoteRange && quoteRange.end > quoteRange.start) {
    combined.push({ ...quoteRange, isQuoteFocus: true });
  }

  if (readingRange && readingRange.end > readingRange.start) {
    combined.push({ start: readingRange.start, end: readingRange.end, isReading: true });
  }
  // Suggestions win over plain note highlights; the reading highlight wins over both.
  for (const sr of suggestionRanges) {
    if (readingRange && sr.start < readingRange.end && sr.end > readingRange.start) continue;
    combined.push(sr);
  }
  for (const nr of noteRanges) {
    if (suggestionRanges.some((sr) => nr.start < sr.end && nr.end > sr.start)) continue;
    if (readingRange && nr.start < readingRange.end && nr.end > readingRange.start) continue;
    combined.push(nr);
  }

  if (combined.length === 0) return [{ text }];
  const others = combined.filter((r) => !r.isQuoteFocus);
  const points = new Set<number>([0, text.length]);
  for (const r of combined) {
    points.add(Math.max(0, r.start));
    points.add(Math.min(text.length, r.end));
  }
  const bounds = [...points].sort((a, b) => a - b);
  const segments: HighlightSegment[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const start = bounds[i];
    const end = bounds[i + 1];
    if (end <= start) continue;
    const covering = others.find((r) => r.start <= start && r.end >= end);
    const inQuote = Boolean(quoteRange && quoteRange.start <= start && quoteRange.end >= end);
    segments.push({
      text: text.slice(start, end),
      noteId: covering?.noteId,
      isOpen: covering?.isOpen,
      isReading: covering?.isReading,
      suggestionId: covering?.suggestionId,
      isQuoteFocus: inQuote,
    });
  }

  return segments;
}

function ProseMarginStrip({
  entityId,
  proseNotes,
  resolutions,
  onSelectNote,
  visibleProse,
  proseStart,
}: {
  entityId: string;
  proseNotes: NoteEntity[];
  resolutions?: Map<string, NoteAnchorResolution>;
  onSelectNote?: (noteId: string) => void;
  visibleProse: string;
  proseStart: number;
}) {
  const { expandedIds, setExpanded } = useExpandedReadNotes();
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
        const quoteMissing =
          Boolean(bodyQuoteAnchor(note, entityId)) && !locateNoteQuote(note, entityId, visibleProse, proseStart);

        if (note.status === "resolved" && !expandedIds.has(note.id)) {
          return (
            <div
              key={note.id}
              className={`prose-margin-card note-card-collapsed ${isOrphaned ? "prose-margin-orphaned" : ""}`}
            >
              <CollapsedNoteLine note={note} onSetExpanded={setExpanded} />
            </div>
          );
        }

        return (
          <button
            key={note.id}
            type="button"
            className={`prose-margin-card ${isOrphaned ? "prose-margin-orphaned" : ""}`}
            {...noteQuoteCardProps(note.id)}
            onClick={() => {
              onSelectNote?.(note.id);
              pinNoteQuote(note.id);
            }}
          >
            <div className="prose-margin-meta">
              <span className={`badge ${note.status === "open" ? "badge-note" : "badge-ok"}`}>
                {note.status}
              </span>
              <span className="badge">{note.kind}</span>
              {isOrphaned && <span className="badge badge-err">orphaned</span>}
              <span className="note-meta">{note.author}</span>
            </div>
            {quote && <div className="prose-margin-quote">&ldquo;{quote}&rdquo;</div>}
            {quoteMissing && <div className="note-quote-missing">quote not found</div>}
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
  onAcceptSuggestion,
  onRejectSuggestion,
}: ProsePaneProps) {
  const [activeSuggestionId, setActiveSuggestionId] = useState<string | null>(null);
  const [editDespiteSuggestions, setEditDespiteSuggestions] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState("");
  const [showHighlights, setShowHighlights] = useState(false);
  const caretRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const quoteMarkRef = useRef<HTMLElement | null>(null);
  const proseScrollTopRef = useRef(0);
  const quoteFocus = useNoteQuoteFocus();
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

  // A newly opened passage starts at its top, so Play reads from the first sentence.
  useLayoutEffect(() => {
    proseScrollTopRef.current = 0;
    for (const element of [textareaRef.current, readingContainerRef.current]) {
      if (!element) continue;
      element.scrollTop = 0;
      if (element instanceof HTMLTextAreaElement) element.setSelectionRange(0, 0);
    }
  }, [entity.id, entity.path]);

  useEffect(() => {
    hoverNoteQuote(null);
    clearPinnedNoteQuote();
  }, [entity.id, entity.path]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") clearPinnedNoteQuote();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
  const quoteProseStart = entity.kind === "scene" ? sceneProseStart : 0;
  const quoteProse = entity.kind === "scene" ? visibleSceneProse : entity.body;

  const quoteFocusNoteId = quoteFocus.hoveredNoteId ?? quoteFocus.pinnedNoteId;
  const quoteFocusNote = proseNotes.find((note) => note.id === quoteFocusNoteId);
  const quoteFocusRange = quoteFocusNote
    ? locateNoteQuote(quoteFocusNote, entity.id, quoteProse, quoteProseStart)
    : null;

  // Center the pinned quote in its own prose container (never the page) after a card click.
  const pinnedScrollCount = quoteFocus.pinnedNoteId ? quoteFocus.pinCount : 0;
  const isPinnedQuoteShown = Boolean(quoteFocus.pinnedNoteId) && quoteFocusNote?.id === quoteFocus.pinnedNoteId && Boolean(quoteFocusRange);

  // The prose swaps between a textarea and the highlight view; carry its scroll position across.
  function attachProseBox<T extends HTMLElement>(ref: { current: T | null }) {
    return (element: T | null) => {
      ref.current = element;
      if (element && !isPinnedQuoteShown) element.scrollTop = proseScrollTopRef.current;
    };
  }
  function rememberProseScroll(event: { currentTarget: HTMLElement }) {
    proseScrollTopRef.current = event.currentTarget.scrollTop;
  }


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

  // Open suggestions on this entity's prose, located in the visible (metadata-stripped) text.
  const suggestionSpans = useMemo<SuggestionSpan[]>(() => {
    const spans: SuggestionSpan[] = [];
    for (const note of proseNotes) {
      if (note.kind !== "suggestion" || note.status !== "open") continue;
      const state = evaluateSuggestion(note, index);
      const anchor = note.anchors.find((a) => a.quote);
      const quote = anchor?.quote ?? "";
      if (state.match.status === "matched") {
        const start = state.match.start - sceneProseStart;
        if (state.match.end - sceneProseStart <= 0) continue;
        spans.push({ note, start: Math.max(0, start), end: state.match.end - sceneProseStart, quote, isStale: false });
      } else {
        spans.push({ note, start: -1, end: -1, quote, isStale: true, staleReason: state.match.reason });
      }
    }
    return spans;
  }, [proseNotes, index, sceneProseStart]);

  const suggestionRanges = suggestionSpans
    .filter((span) => !span.isStale)
    .map((span) => ({ start: span.start, end: span.end, suggestionId: span.note.id }));
  const staleSuggestions = suggestionSpans.filter((span) => span.isStale);
  const activeSuggestion = suggestionSpans.find((span) => span.note.id === activeSuggestionId);

  const showSuggestionHighlights =
    !editDespiteSuggestions && suggestionSpans.some((span) => !span.isStale);

  const highlightRanges = useMemo(() => {
    const out: { start: number; end: number; noteId: string; isOpen: boolean }[] = [];
    for (const note of proseNotes) {
      const res = resolutions?.get(note.id);
      if (!res) continue;
      if (note.kind === "suggestion") continue;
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

  // The highlighted prose is a div, so its selection lives in window.getSelection(), not in a textarea.
  const proseSelectionRef = useRef<ProseSelection | null>(null);
  const userClearedSelectionRef = useRef(false);

  const captureProseSelection = useCallback(() => {
    const container = readingContainerRef.current;
    if (!container) return;
    const selection = readProseSelection(container, window.getSelection());
    if (selection) {
      proseSelectionRef.current = selection;
      userClearedSelectionRef.current = false;
      caretRef.current = { start: selection.start, end: selection.end };
      setSelectedQuote(selection.quote);
      return;
    }
    // Only a deliberate click or key press inside the prose clears the saved quote; re-renders also drop it.
    if (userClearedSelectionRef.current) {
      proseSelectionRef.current = null;
      setSelectedQuote("");
    }
    userClearedSelectionRef.current = false;
  }, []);

  // Playback re-renders the highlighted prose on every sentence, which drops the DOM selection; put it back.
  useLayoutEffect(() => {
    const container = readingContainerRef.current;
    const saved = proseSelectionRef.current;
    if (!container || !saved) return;
    if (!readProseSelection(container, window.getSelection())) restoreProseSelection(container, saved);
  });

  useEffect(() => {
    proseSelectionRef.current = null;
  }, [entity.id, entity.path]);

  function handleChangeSpeed(nextSpeed: number) {
    playerRef.current?.setSpeed(nextSpeed);
    onChangeTtsSettings?.({ ...ttsSettings, speed: nextSpeed });
  }

  const isReadingActive =
    playback.activeSentence !== null &&
    (playback.status === "playing" ||
      playback.status === "paused" ||
      playback.status === "loading");

  const readingContainerRef = useRef<HTMLDivElement | null>(null);
  const { isFollowing, resumeFollow, dispatchFollow } = useAutoFollow(
    readingContainerRef,
    activeReadingRef,
    isReadingActive,
    `${playback.activeSentence?.start ?? -1}:${playback.activeSentence?.end ?? -1}`,
  );

  useEffect(() => {
    const mark = quoteMarkRef.current;
    const container = readingContainerRef.current;
    if (!pinnedScrollCount || !mark || !container) return;
    // Clicking a note counts as a manual scroll, so read-aloud stops pulling the view back.
    dispatchFollow("note-click");
    const zoom = currentZoomFactor();
    const markTopInBox =
      (mark.getBoundingClientRect().top - container.getBoundingClientRect().top) / zoom - container.clientTop;
    container.scrollTop = centeredScrollTop(container, markTopInBox, mark.getBoundingClientRect().height / zoom);
  }, [pinnedScrollCount]);

  useEffect(() => onNoteQuotePin(() => dispatchFollow("note-click")), [dispatchFollow]);

  function renderHighlightedProse(text: string) {
    const readingRange = isReadingActive && playback.activeSentence
      ? { start: playback.activeSentence.start, end: playback.activeSentence.end }
      : null;
    const showSuggestions = !isReadingActive && suggestionRanges.length > 0;
    const segments = buildHighlightSegments(
      text,
      showHighlights ? highlightRanges : [],
      readingRange,
      showSuggestions ? suggestionRanges : [],
      quoteFocusRange,
    );
    return (
      <div
        className="prose-body prose-highlighted"
        ref={attachProseBox(readingContainerRef)}
        onScroll={rememberProseScroll}
        tabIndex={-1}
        onMouseUp={captureProseSelection}
        onKeyUp={captureProseSelection}
        onMouseDown={() => {
          userClearedSelectionRef.current = true;
        }}
        onKeyDown={() => {
          userClearedSelectionRef.current = true;
        }}
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest(".prose-mark-quote")) clearPinnedNoteQuote();
        }}
      >
        {segments.map((seg, idx) => {
          if (seg.isQuoteFocus) {
            const classes = ["prose-mark-quote"];
            if (seg.isReading) classes.push("prose-mark-reading");
            if (seg.suggestionId) classes.push("prose-mark-suggestion");
            if (seg.noteId) classes.push(seg.isOpen ? "prose-mark-open" : "prose-mark-closed");
            return (
              <mark
                key={idx}
                ref={(el) => {
                  quoteMarkRef.current = el;
                  if (seg.isReading) activeReadingRef.current = el;
                }}
                className={classes.join(" ")}
              >
                {seg.text}
              </mark>
            );
          }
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
          if (seg.suggestionId) {
            const suggestionId = seg.suggestionId;
            return (
              <mark
                key={idx}
                className={"prose-mark prose-mark-suggestion" + (activeSuggestionId === suggestionId ? " prose-mark-suggestion-active" : "")}
                title="Suggestion: click to review"
                onClick={() => setActiveSuggestionId((prev) => (prev === suggestionId ? null : suggestionId))}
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

  function renderSuggestionReview() {
    if (isReadingActive) return null;
    const cardFor = (span: SuggestionSpan) => (
      <SuggestionCard
        key={span.note.id}
        note={span.note}
        quote={span.quote}
        isStale={span.isStale}
        staleReason={span.staleReason}
        onAccept={(note) => {
          onAcceptSuggestion?.(note);
          setActiveSuggestionId(null);
        }}
        onReject={(note, reply) => {
          onRejectSuggestion?.(note, reply);
          setActiveSuggestionId(null);
        }}
        onClose={span.isStale ? undefined : () => setActiveSuggestionId(null)}
      />
    );
    if (!activeSuggestion && staleSuggestions.length === 0) return null;
    return (
      <div className="suggestion-review">
        {activeSuggestion && !activeSuggestion.isStale && cardFor(activeSuggestion)}
        {staleSuggestions.map(cardFor)}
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
            showFollow={isReadingActive && !isFollowing}
            onFollow={resumeFollow}
            onPlayOrPause={() => {
              dispatchFollow("play");
              handlePlayOrPause();
            }}
            onStop={() => playerRef.current?.stop()}
            onSkipPrev={() => {
              dispatchFollow("skip");
              playerRef.current?.skip(-1);
            }}
            onSkipNext={() => {
              dispatchFollow("skip");
              playerRef.current?.skip(1);
            }}
            onChangeSpeed={handleChangeSpeed}
          />
        )}
        {onAddProseNote && (
          <button
            type="button"
            className="btn btn-xs"
            onMouseDown={(e) => {
              // Keep the prose selection visible and intact while the button takes the click.
              if (proseSelectionRef.current) e.preventDefault();
            }}
            onClick={() => {
              onAddProseNote(selectedQuote || undefined);
              setSelectedQuote("");
              proseSelectionRef.current = null;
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
        {suggestionRanges.length > 0 && !isReadingActive && (
          <span className="badge badge-suggestion">{suggestionRanges.length} suggestion{suggestionRanges.length === 1 ? "" : "s"}</span>
        )}
        {canHighlight && (highlightRanges.length > 0 || suggestionRanges.length > 0) && !isReadingActive && (
          <button
            type="button"
            className={`btn btn-xs ${showHighlights ? "btn-active" : ""}`}
            style={{ marginLeft: "auto" }}
            onClick={() => {
              if (showSuggestionHighlights) {
                setEditDespiteSuggestions(true);
                setShowHighlights(false);
                return;
              }
              setEditDespiteSuggestions(false);
              setShowHighlights((prev) => !prev);
            }}
          >
            {showHighlights || showSuggestionHighlights
              ? "Edit prose"
              : `View highlights (${highlightRanges.length + suggestionRanges.length})`}
          </button>
        )}
      </div>
    );
  }

  if (entity.kind === "scene" && resolvedScene) {
    const isExternal = resolvedScene.sourcePath !== entity.path;

    return (
      <div className="pane-scroll prose-pane">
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
            {showHighlights || isReadingActive || showSuggestionHighlights || quoteFocusRange ? (
              renderHighlightedProse(visibleSceneProse)
            ) : (
              <textarea
                ref={attachProseBox(textareaRef)}
                onScroll={rememberProseScroll}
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
              visibleProse={quoteProse}
              proseStart={quoteProseStart}
            />
          </div>
        )}
        {!resolvedScene.missing && renderSuggestionReview()}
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
    <div className="pane-scroll prose-pane">
      {renderProseToolbar(true)}
      <div className={`prose-layout ${proseNotes.length > 0 ? "prose-layout-with-margin" : ""}`}>
        {showHighlights || isReadingActive || showSuggestionHighlights || quoteFocusRange ? (
          renderHighlightedProse(entity.body)
        ) : (
          <textarea
            ref={attachProseBox(textareaRef)}
                onScroll={rememberProseScroll}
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
          visibleProse={quoteProse}
          proseStart={quoteProseStart}
        />
        {renderSuggestionReview()}
      </div>
    </div>
  );
}
