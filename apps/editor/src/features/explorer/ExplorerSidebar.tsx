import { useEffect, useMemo, useState } from "react";
import { CreateEntryButton } from "../create-entry/CreateEntryDialog.js";
import type { CreateEntryRequest } from "../create-entry/CreateEntryDialog.js";
import type {
  OrderedBookNode,
  OrderedChapterNode,
  StoryEntity,
  StoryIndex,
  StoryOutline,
  VirtualFile,
} from "@storyboard-editor/repo";
import { listManifestAssets } from "../art-gallery/artManifestModel.js";
import {
  countStoryEntities,
  filterStorySection,
  groupCharactersByFaction,
  listOtherMarkdownFiles,
  matchesEntityFilter,
  type EntityIssueSummary,
} from "./explorerModel.js";

export interface ExplorerSidebarProps {
  outline: StoryOutline;
  index: StoryIndex;
  selectedKey: string | null;
  selectedMarkdownPath: string | null;
  issueSummaryByKey: Map<string, EntityIssueSummary>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  onSelectEntity: (key: string, pin: boolean) => void;
  onSelectMarkdown: (path: string, pin: boolean) => void;
  onOpenBoard: () => void;
  onReorderBook: (seriesId: string, bookId: string, toIndex: number) => void;
  onMoveChapter: (
    chapterId: string,
    toBookId: string,
    toActId: string | undefined,
    toIndex: number,
  ) => void;
  onCreateEntry?: (request: CreateEntryRequest) => void;
  onSelectArtAsset?: (entityRef: string) => void;
}

type SectionId =
  | "story"
  | "unplaced"
  | "characters"
  | "world"
  | "production"
  | "legal"
  | "other";

type DragPayload =
  | { type: "book"; seriesId: string; bookId: string }
  | { type: "chapter"; chapterId: string };

const STORAGE_KEY = "storyboard-editor:explorer-sections";

const DEFAULT_EXPANDED: Record<SectionId, boolean> = {
  story: true,
  unplaced: true,
  characters: true,
  world: false,
  production: false,
  legal: false,
  other: false,
};

function loadExpandedSections(): Record<SectionId, boolean> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_EXPANDED;
    const parsed = JSON.parse(raw) as Partial<Record<SectionId, boolean>>;
    return { ...DEFAULT_EXPANDED, ...parsed };
  } catch {
    return DEFAULT_EXPANDED;
  }
}

function EntityRow({
  entity,
  label,
  selectedKey,
  issueSummaryByKey,
  openNoteCountByEntityId,
  unreviewedEntityIds,
  activeParticipantName,
  onSelect,
  draggable,
  onDragStart,
  onDragOver,
  onDrop,
  actions,
  caret,
}: {
  entity?: StoryEntity;
  label: string;
  selectedKey: string | null;
  issueSummaryByKey: Map<string, EntityIssueSummary>;
  openNoteCountByEntityId: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  onSelect: (key: string, pin: boolean) => void;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  actions?: React.ReactNode;
  caret?: React.ReactNode;
}) {
  const key = entity?.key;
  const isSelected = Boolean(key && key === selectedKey);
  const summary = key ? issueSummaryByKey.get(key) : undefined;
  const noteCount = entity?.id ? (openNoteCountByEntityId.get(entity.id) ?? 0) : 0;
  const isUnreviewed = Boolean(entity?.id && unreviewedEntityIds?.has(entity.id));
  const participantLabel = activeParticipantName ?? "participant";

  return (
    <div
      className={`tree-row ${isSelected ? "selected" : ""}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {caret}
      <button
        type="button"
        className={`tree-item ${isSelected ? "selected" : ""} ${entity ? "" : "missing"}`}
        disabled={!entity}
        onClick={() => key && onSelect(key, false)}
        onDoubleClick={() => key && onSelect(key, true)}
        title={entity ? entity.path : `Missing entity: ${label}`}
      >
        <span className="tree-item-label">{label}</span>
        <span className="row-indicators">
          {isUnreviewed && (
            <span
              className="indicator-dot"
              title={`Changed since ${participantLabel} last reviewed`}
              aria-label={`Changed since ${participantLabel} last reviewed`}
            />
          )}
          {noteCount > 0 && (
            <span className="indicator-note" title={`${noteCount} open note(s)`}>
              ✎{noteCount}
            </span>
          )}
          {summary && summary.errors > 0 && (
            <span className="indicator-err" title={summary.tooltip}>
              ✕{summary.errors}
            </span>
          )}
          {summary && summary.errors === 0 && summary.warnings > 0 && (
            <span className="indicator-warn" title={summary.tooltip}>
              ▲{summary.warnings}
            </span>
          )}
        </span>
      </button>
      {actions && <span className="tree-actions">{actions}</span>}
    </div>
  );
}

function CollapseCaret({
  collapsed,
  hasChildren,
  onToggle,
}: {
  collapsed: boolean;
  hasChildren: boolean;
  onToggle: () => void;
}) {
  if (!hasChildren) return <span className="tree-caret" />;
  return (
    <button
      type="button"
      className="tree-caret tree-caret-btn"
      aria-expanded={!collapsed}
      title={collapsed ? "Expand" : "Collapse"}
      onClick={onToggle}
    >
      {collapsed ? "▸" : "▾"}
    </button>
  );
}

function CollapsibleSection({
  id,
  title,
  count,
  expanded,
  filterValue,
  onToggle,
  onFilterChange,
  extraAction,
  children,
}: {
  id: SectionId;
  title: string;
  count: number;
  expanded: boolean;
  filterValue: string;
  onToggle: (id: SectionId) => void;
  onFilterChange: (id: SectionId, value: string) => void;
  extraAction?: React.ReactNode;
  children: () => React.ReactNode;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const showFilter = filterOpen || filterValue.length > 0;
  const isOpen = expanded || filterValue.length > 0;

  return (
    <section className="explorer-section" aria-label={title}>
      <div className="explorer-section-header">
        <button
          type="button"
          className="explorer-section-toggle"
          aria-expanded={isOpen}
          onClick={() => onToggle(id)}
        >
          <span className="tree-caret">{isOpen ? "▾" : "▸"}</span>
          <span className="explorer-section-title">{title}</span>
          <span className="section-count">{count}</span>
        </button>
        <div className="explorer-section-actions">
          {extraAction}
          <button
            type="button"
            className={`icon-btn ${showFilter ? "active" : ""}`}
            title={`Filter ${title}`}
            aria-label={`Filter ${title}`}
            onClick={() => {
              if (showFilter && filterValue) {
                onFilterChange(id, "");
                setFilterOpen(false);
              } else {
                setFilterOpen((prev) => !prev);
              }
            }}
          >
            ⌕
          </button>
        </div>
      </div>

      {showFilter && (
        <div className="section-filter-wrap">
          <input
            type="text"
            className="section-filter-input"
            placeholder={`Filter ${title.toLowerCase()}...`}
            value={filterValue}
            onChange={(e) => onFilterChange(id, e.target.value)}
            autoFocus={filterOpen}
          />
          {filterValue && (
            <button
              type="button"
              className="section-filter-clear"
              title="Clear filter"
              onClick={() => onFilterChange(id, "")}
            >
              ×
            </button>
          )}
        </div>
      )}

      {isOpen && <div className="explorer-section-body">{children()}</div>}
    </section>
  );
}

function SubSection({
  title,
  count,
  forceExpand,
  defaultCollapsed = false,
  action,
  children,
}: {
  title: string;
  count: number;
  forceExpand: boolean;
  defaultCollapsed?: boolean;
  action?: React.ReactNode;
  children: () => React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const isOpen = forceExpand || !collapsed;

  return (
    <div className="explorer-subsection">
      <div className="explorer-subsection-row">
        <button
          type="button"
          className="explorer-subsection-header"
          aria-expanded={isOpen}
          onClick={() => setCollapsed((prev) => !prev)}
        >
          <span className="tree-caret">{isOpen ? "▾" : "▸"}</span>
          <span className="explorer-subsection-title">{title}</span>
          <span className="section-count">{count}</span>
        </button>
        {action}
      </div>
      {isOpen && <div className="explorer-subsection-body">{children()}</div>}
    </div>
  );
}

function ChapterSubtree({
  chapter,
  bookId,
  actId,
  chapterIdx,
  totalChapters,
  selectedKey,
  issueSummaryByKey,
  openNoteCountByEntityId,
  unreviewedEntityIds,
  activeParticipantName,
  forceExpand,
  onSelect,
  drag,
  setDrag,
  onMoveChapter,
}: {
  chapter: OrderedChapterNode;
  bookId?: string;
  actId?: string;
  chapterIdx: number;
  totalChapters: number;
  selectedKey: string | null;
  issueSummaryByKey: Map<string, EntityIssueSummary>;
  openNoteCountByEntityId: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  forceExpand: boolean;
  onSelect: (key: string, pin: boolean) => void;
  drag: DragPayload | null;
  setDrag: (d: DragPayload | null) => void;
  onMoveChapter: ExplorerSidebarProps["onMoveChapter"];
}) {
  const [collapsed, setCollapsed] = useState(false);
  const hasChildren = chapter.scenes.length > 0 || Boolean(chapter.stateDiff);
  const canReorder = Boolean(bookId && chapter.entity);
  const isOpen = forceExpand || !collapsed;

  return (
    <div className="tree-group">
      <EntityRow
        entity={chapter.entity}
        label={`Ch ${chapter.displayNumber}: ${chapter.entity?.title ?? chapter.chapterId}`}
        selectedKey={selectedKey}
        issueSummaryByKey={issueSummaryByKey}
        openNoteCountByEntityId={openNoteCountByEntityId}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
        caret={
          <CollapseCaret
            collapsed={!isOpen}
            hasChildren={hasChildren}
            onToggle={() => setCollapsed((c) => !c)}
          />
        }
        draggable={canReorder}
        onDragStart={() => canReorder && setDrag({ type: "chapter", chapterId: chapter.chapterId })}
        onDragOver={(e) => {
          if (drag?.type === "chapter" && bookId) e.preventDefault();
        }}
        onDrop={(e) => {
          if (drag?.type === "chapter" && bookId) {
            e.preventDefault();
            onMoveChapter(drag.chapterId, bookId, actId, chapterIdx);
            setDrag(null);
          }
        }}
        actions={
          canReorder && bookId ? (
            <>
              <button
                type="button"
                className="tree-mini-btn"
                title="Move chapter up"
                disabled={chapterIdx === 0}
                onClick={() => onMoveChapter(chapter.chapterId, bookId, actId, chapterIdx - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="tree-mini-btn"
                title="Move chapter down"
                disabled={chapterIdx >= totalChapters - 1}
                onClick={() => onMoveChapter(chapter.chapterId, bookId, actId, chapterIdx + 1)}
              >
                ↓
              </button>
            </>
          ) : undefined
        }
      />
      {isOpen && (
        <div className="tree-children">
          {chapter.scenes.map((scene) => (
            <EntityRow
              key={scene.sceneId}
              entity={scene.entity}
              label={`${scene.displayNumber}. ${scene.entity?.title ?? scene.sceneId}`}
              selectedKey={selectedKey}
              issueSummaryByKey={issueSummaryByKey}
              openNoteCountByEntityId={openNoteCountByEntityId}
              unreviewedEntityIds={unreviewedEntityIds}
              activeParticipantName={activeParticipantName}
              onSelect={onSelect}
            />
          ))}
          {chapter.stateDiff && (
            <EntityRow
              entity={chapter.stateDiff}
              label={`State: ${chapter.stateDiff.title}`}
              selectedKey={selectedKey}
              issueSummaryByKey={issueSummaryByKey}
              openNoteCountByEntityId={openNoteCountByEntityId}
              unreviewedEntityIds={unreviewedEntityIds}
              activeParticipantName={activeParticipantName}
              onSelect={onSelect}
            />
          )}
        </div>
      )}
    </div>
  );
}

function BookSubtree({
  book,
  seriesId,
  bookIdx,
  totalBooks,
  selectedKey,
  issueSummaryByKey,
  openNoteCountByEntityId,
  unreviewedEntityIds,
  activeParticipantName,
  forceExpand,
  onSelect,
  drag,
  setDrag,
  onReorderBook,
  onMoveChapter,
}: {
  book: OrderedBookNode;
  seriesId?: string;
  bookIdx: number;
  totalBooks: number;
  selectedKey: string | null;
  issueSummaryByKey: Map<string, EntityIssueSummary>;
  openNoteCountByEntityId: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  forceExpand: boolean;
  onSelect: (key: string, pin: boolean) => void;
  drag: DragPayload | null;
  setDrag: (d: DragPayload | null) => void;
  onReorderBook: ExplorerSidebarProps["onReorderBook"];
  onMoveChapter: ExplorerSidebarProps["onMoveChapter"];
}) {
  const [collapsed, setCollapsed] = useState(false);
  const hasChildren = book.acts.length > 0 || book.chapters.length > 0;
  const canReorder = Boolean(seriesId && book.entity);
  const isOpen = forceExpand || !collapsed;

  return (
    <div className="tree-group">
      <EntityRow
        entity={book.entity}
        label={`Book ${book.displayNumber}: ${book.entity?.title ?? book.bookId}`}
        selectedKey={selectedKey}
        issueSummaryByKey={issueSummaryByKey}
        openNoteCountByEntityId={openNoteCountByEntityId}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
        caret={
          <CollapseCaret
            collapsed={!isOpen}
            hasChildren={hasChildren}
            onToggle={() => setCollapsed((c) => !c)}
          />
        }
        draggable={canReorder}
        onDragStart={() =>
          canReorder && seriesId && setDrag({ type: "book", seriesId, bookId: book.bookId })
        }
        onDragOver={(e) => {
          if (drag?.type === "book" && drag.seriesId === seriesId) e.preventDefault();
        }}
        onDrop={(e) => {
          if (drag?.type === "book" && seriesId && drag.seriesId === seriesId) {
            e.preventDefault();
            onReorderBook(seriesId, drag.bookId, bookIdx);
            setDrag(null);
          }
        }}
        actions={
          canReorder && seriesId ? (
            <>
              <button
                type="button"
                className="tree-mini-btn"
                title="Move book up"
                disabled={bookIdx === 0}
                onClick={() => onReorderBook(seriesId, book.bookId, bookIdx - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="tree-mini-btn"
                title="Move book down"
                disabled={bookIdx >= totalBooks - 1}
                onClick={() => onReorderBook(seriesId, book.bookId, bookIdx + 1)}
              >
                ↓
              </button>
            </>
          ) : undefined
        }
      />
      {isOpen && (
        <div className="tree-children">
          {book.acts.map((act) => (
            <div key={act.actId} className="tree-group">
              <div className="tree-act-label">
                Act {act.displayNumber}: {act.title}
              </div>
              <div className="tree-children">
                {act.chapters.map((chapter, chIdx) => (
                  <ChapterSubtree
                    key={chapter.chapterId}
                    chapter={chapter}
                    bookId={book.bookId}
                    actId={act.actId}
                    chapterIdx={chIdx}
                    totalChapters={act.chapters.length}
                    selectedKey={selectedKey}
                    issueSummaryByKey={issueSummaryByKey}
                    openNoteCountByEntityId={openNoteCountByEntityId}
                    unreviewedEntityIds={unreviewedEntityIds}
                    activeParticipantName={activeParticipantName}
                    forceExpand={forceExpand}
                    onSelect={onSelect}
                    drag={drag}
                    setDrag={setDrag}
                    onMoveChapter={onMoveChapter}
                  />
                ))}
              </div>
            </div>
          ))}
          {book.chapters.map((chapter, chIdx) => (
            <ChapterSubtree
              key={chapter.chapterId}
              chapter={chapter}
              bookId={book.bookId}
              chapterIdx={chIdx}
              totalChapters={book.chapters.length}
              selectedKey={selectedKey}
              issueSummaryByKey={issueSummaryByKey}
              openNoteCountByEntityId={openNoteCountByEntityId}
              unreviewedEntityIds={unreviewedEntityIds}
              activeParticipantName={activeParticipantName}
              forceExpand={forceExpand}
              onSelect={onSelect}
              drag={drag}
              setDrag={setDrag}
              onMoveChapter={onMoveChapter}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function ExplorerSidebar({
  outline,
  index,
  selectedKey,
  selectedMarkdownPath,
  issueSummaryByKey,
  unreviewedEntityIds,
  activeParticipantName,
  onSelectEntity,
  onSelectMarkdown,
  onOpenBoard,
  onReorderBook,
  onMoveChapter,
  onCreateEntry,
  onSelectArtAsset,
}: ExplorerSidebarProps) {
  const [expanded, setExpanded] = useState<Record<SectionId, boolean>>(loadExpandedSections);
  const [filters, setFilters] = useState<Record<SectionId, string>>({
    story: "",
    unplaced: "",
    characters: "",
    world: "",
    production: "",
    legal: "",
    other: "",
  });
  const [drag, setDrag] = useState<DragPayload | null>(null);
  const [showLegend, setShowLegend] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(expanded));
    } catch {
      // ignore storage quota errors
    }
  }, [expanded]);

  function toggleSection(id: SectionId) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function updateFilter(id: SectionId, value: string) {
    setFilters((prev) => ({ ...prev, [id]: value }));
  }

  const storyCount = useMemo(() => countStoryEntities(outline), [outline]);
  const filteredStory = useMemo(
    () => filterStorySection(outline, filters.story),
    [outline, filters.story],
  );

  const filteredUnplaced = useMemo(
    () => outline.unplacedScenes.filter((s) => matchesEntityFilter(s, filters.unplaced)),
    [outline.unplacedScenes, filters.unplaced],
  );

  const filteredCharGroups = useMemo(() => {
    const matchingChars = outline.characters.filter((c) =>
      matchesEntityFilter(c, filters.characters),
    );
    return groupCharactersByFaction(matchingChars, index);
  }, [outline.characters, index, filters.characters]);

  const filteredLocations = useMemo(
    () => outline.locations.filter((e) => matchesEntityFilter(e, filters.world)),
    [outline.locations, filters.world],
  );
  const filteredFactions = useMemo(
    () => outline.factions.filter((e) => matchesEntityFilter(e, filters.world)),
    [outline.factions, filters.world],
  );
  const filteredTech = useMemo(
    () => outline.techAndProps.filter((e) => matchesEntityFilter(e, filters.world)),
    [outline.techAndProps, filters.world],
  );
  const worldCount = outline.locations.length + outline.factions.length + outline.techAndProps.length;

  const filteredAudio = useMemo(
    () => outline.audio.filter((e) => matchesEntityFilter(e, filters.production)),
    [outline.audio, filters.production],
  );
  const filteredArt = useMemo(
    () => outline.art.filter((e) => matchesEntityFilter(e, filters.production)),
    [outline.art, filters.production],
  );
  const productionCount = outline.audio.length + outline.art.length;

  const filteredLegal = useMemo(
    () => outline.legal.filter((e) => matchesEntityFilter(e, filters.legal)),
    [outline.legal, filters.legal],
  );

  const otherMarkdownFiles = useMemo<VirtualFile[]>(() => listOtherMarkdownFiles(index), [index]);
  const filteredOtherEntities = useMemo(
    () => outline.other.filter((e) => matchesEntityFilter(e, filters.other)),
    [outline.other, filters.other],
  );
  const filteredOtherMd = useMemo(() => {
    const q = filters.other.trim().toLowerCase();
    if (!q) return otherMarkdownFiles;
    return otherMarkdownFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [otherMarkdownFiles, filters.other]);
  const otherCount = outline.other.length + otherMarkdownFiles.length;

  return (
    <div className="sidebar-view">
      <div className="sidebar-header">
        <span>EXPLORER</span>
        <div className="sidebar-header-actions">
          <button
            type="button"
            className={`icon-btn ${showLegend ? "active" : ""}`}
            title="Badge legend"
            aria-label="Badge legend"
            onClick={() => setShowLegend((prev) => !prev)}
          >
            ?
          </button>
        </div>
      </div>

      {showLegend && (
        <div className="legend-popover" role="note" aria-label="Badge Legend">
          <div className="legend-row">
            <span className="indicator-dot" />
            <span>Changed since {activeParticipantName ?? "participant"} last reviewed</span>
          </div>
          <div className="legend-row">
            <span className="indicator-note">✎2</span>
            <span>Open agent notes on this entity</span>
          </div>
          <div className="legend-row">
            <span className="indicator-err">✕3</span>
            <span>Errors (hover row for breakdown)</span>
          </div>
          <div className="legend-row">
            <span className="indicator-warn">▲1</span>
            <span>Warnings</span>
          </div>
        </div>
      )}

      <div className="pane-scroll">
        <CollapsibleSection
          id="story"
          title="Story"
          count={storyCount}
          expanded={expanded.story}
          filterValue={filters.story}
          onToggle={toggleSection}
          onFilterChange={updateFilter}
          extraAction={
            <button
              type="button"
              className="icon-btn"
              title="Open Scene Board"
              aria-label="Open Scene Board"
              onClick={onOpenBoard}
            >
              ⊞
            </button>
          }
        >
          {() => {
            const force = filters.story.trim().length > 0;
            const hasAny =
              filteredStory.series.length > 0 ||
              filteredStory.unplacedBooks.length > 0 ||
              filteredStory.unplacedChapters.length > 0;

            if (!hasAny) {
              return <div className="section-empty">No story structure yet.</div>;
            }

            return (
              <>
                {filteredStory.series.map((s) => (
                  <div key={s.entity.key} className="tree-group">
                    <EntityRow
                      entity={s.entity}
                      label={`Series: ${s.entity.title}`}
                      selectedKey={selectedKey}
                      issueSummaryByKey={issueSummaryByKey}
                      openNoteCountByEntityId={index.openNoteCountByEntityId}
                      unreviewedEntityIds={unreviewedEntityIds}
                      activeParticipantName={activeParticipantName}
                      onSelect={onSelectEntity}
                    />
                    <div className="tree-children">
                      {s.books.map((book, bIdx) => (
                        <BookSubtree
                          key={book.bookId}
                          book={book}
                          seriesId={s.entity.id}
                          bookIdx={bIdx}
                          totalBooks={s.books.length}
                          selectedKey={selectedKey}
                          issueSummaryByKey={issueSummaryByKey}
                          openNoteCountByEntityId={index.openNoteCountByEntityId}
                          unreviewedEntityIds={unreviewedEntityIds}
                          activeParticipantName={activeParticipantName}
                          forceExpand={force}
                          onSelect={onSelectEntity}
                          drag={drag}
                          setDrag={setDrag}
                          onReorderBook={onReorderBook}
                          onMoveChapter={onMoveChapter}
                        />
                      ))}
                    </div>
                  </div>
                ))}
                {filteredStory.unplacedBooks.map((book, bIdx) => (
                  <BookSubtree
                    key={book.bookId}
                    book={book}
                    bookIdx={bIdx}
                    totalBooks={filteredStory.unplacedBooks.length}
                    selectedKey={selectedKey}
                    issueSummaryByKey={issueSummaryByKey}
                    openNoteCountByEntityId={index.openNoteCountByEntityId}
                    unreviewedEntityIds={unreviewedEntityIds}
                    activeParticipantName={activeParticipantName}
                    forceExpand={force}
                    onSelect={onSelectEntity}
                    drag={drag}
                    setDrag={setDrag}
                    onReorderBook={onReorderBook}
                    onMoveChapter={onMoveChapter}
                  />
                ))}
                {filteredStory.unplacedChapters.map((chapter, chIdx) => (
                  <ChapterSubtree
                    key={chapter.chapterId}
                    chapter={chapter}
                    chapterIdx={chIdx}
                    totalChapters={filteredStory.unplacedChapters.length}
                    selectedKey={selectedKey}
                    issueSummaryByKey={issueSummaryByKey}
                    openNoteCountByEntityId={index.openNoteCountByEntityId}
                    unreviewedEntityIds={unreviewedEntityIds}
                    activeParticipantName={activeParticipantName}
                    forceExpand={force}
                    onSelect={onSelectEntity}
                    drag={drag}
                    setDrag={setDrag}
                    onMoveChapter={onMoveChapter}
                  />
                ))}
              </>
            );
          }}
        </CollapsibleSection>

        <CollapsibleSection
          id="unplaced"
          title="Unplaced Passages"
          count={outline.unplacedScenes.length}
          expanded={expanded.unplaced}
          filterValue={filters.unplaced}
          onToggle={toggleSection}
          onFilterChange={updateFilter}
        >
          {() =>
            filteredUnplaced.length === 0 ? (
              <div className="section-empty">
                {filters.unplaced ? "No matching passages." : "No unplaced passages."}
              </div>
            ) : (
              filteredUnplaced.map((scene) => (
                <EntityRow
                  key={scene.key}
                  entity={scene}
                  label={scene.title}
                  selectedKey={selectedKey}
                  issueSummaryByKey={issueSummaryByKey}
                  openNoteCountByEntityId={index.openNoteCountByEntityId}
                  unreviewedEntityIds={unreviewedEntityIds}
                  activeParticipantName={activeParticipantName}
                  onSelect={onSelectEntity}
                />
              ))
            )
          }
        </CollapsibleSection>

        <CollapsibleSection
          id="characters"
          title="Characters"
          count={outline.characters.length}
          expanded={expanded.characters}
          filterValue={filters.characters}
          onToggle={toggleSection}
          onFilterChange={updateFilter}
          extraAction={
            onCreateEntry && (
              <CreateEntryButton
                label="character"
                onClick={() => onCreateEntry({ label: "character", prefixes: ["char"] })}
              />
            )
          }
        >
          {() =>
            filteredCharGroups.length === 0 ? (
              <div className="section-empty">
                {filters.characters ? "No matching characters." : "No character sheets yet."}
              </div>
            ) : (
              filteredCharGroups.map((group) => (
                <SubSection
                  key={group.factionId ?? "_independent"}
                  title={group.label}
                  count={group.characters.length}
                  forceExpand={filters.characters.trim().length > 0}
                >
                  {() =>
                    group.characters.map((char) => (
                      <EntityRow
                        key={char.key}
                        entity={char}
                        label={char.title}
                        selectedKey={selectedKey}
                        issueSummaryByKey={issueSummaryByKey}
                        openNoteCountByEntityId={index.openNoteCountByEntityId}
                        unreviewedEntityIds={unreviewedEntityIds}
                        activeParticipantName={activeParticipantName}
                        onSelect={onSelectEntity}
                      />
                    ))
                  }
                </SubSection>
              ))
            )
          }
        </CollapsibleSection>

        <CollapsibleSection
          id="world"
          title="World"
          count={worldCount}
          expanded={expanded.world}
          filterValue={filters.world}
          onToggle={toggleSection}
          onFilterChange={updateFilter}
        >
          {() => {
            const force = filters.world.trim().length > 0;
            return (
              <>
                <SubSection
                  title="Locations"
                  count={filteredLocations.length}
                  forceExpand={force && filteredLocations.length > 0}
                  action={
                    onCreateEntry && (
                      <CreateEntryButton
                        label="location"
                        onClick={() => onCreateEntry({ label: "location", prefixes: ["loc"] })}
                      />
                    )
                  }
                >
                  {() =>
                    filteredLocations.length === 0 ? (
                      <div className="section-empty">None</div>
                    ) : (
                      filteredLocations.map((loc) => (
                        <EntityRow
                          key={loc.key}
                          entity={loc}
                          label={loc.title}
                          selectedKey={selectedKey}
                          issueSummaryByKey={issueSummaryByKey}
                          openNoteCountByEntityId={index.openNoteCountByEntityId}
                          unreviewedEntityIds={unreviewedEntityIds}
                          activeParticipantName={activeParticipantName}
                          onSelect={onSelectEntity}
                        />
                      ))
                    )
                  }
                </SubSection>
                <SubSection
                  title="Factions"
                  count={filteredFactions.length}
                  forceExpand={force && filteredFactions.length > 0}
                  action={
                    onCreateEntry && (
                      <CreateEntryButton
                        label="faction"
                        onClick={() => onCreateEntry({ label: "faction", prefixes: ["faction"] })}
                      />
                    )
                  }
                >
                  {() =>
                    filteredFactions.length === 0 ? (
                      <div className="section-empty">None</div>
                    ) : (
                      filteredFactions.map((faction) => (
                        <EntityRow
                          key={faction.key}
                          entity={faction}
                          label={faction.title}
                          selectedKey={selectedKey}
                          issueSummaryByKey={issueSummaryByKey}
                          openNoteCountByEntityId={index.openNoteCountByEntityId}
                          unreviewedEntityIds={unreviewedEntityIds}
                          activeParticipantName={activeParticipantName}
                          onSelect={onSelectEntity}
                        />
                      ))
                    )
                  }
                </SubSection>
                <SubSection
                  title="Tech & Props"
                  count={filteredTech.length}
                  forceExpand={force && filteredTech.length > 0}
                  action={
                    onCreateEntry && (
                      <CreateEntryButton
                        label="mech or prop"
                        onClick={() =>
                          onCreateEntry({ label: "mech or prop", prefixes: ["mech", "prop"] })
                        }
                      />
                    )
                  }
                >
                  {() =>
                    filteredTech.length === 0 ? (
                      <div className="section-empty">None</div>
                    ) : (
                      filteredTech.map((asset) => (
                        <EntityRow
                          key={asset.key}
                          entity={asset}
                          label={asset.title}
                          selectedKey={selectedKey}
                          issueSummaryByKey={issueSummaryByKey}
                          openNoteCountByEntityId={index.openNoteCountByEntityId}
                          unreviewedEntityIds={unreviewedEntityIds}
                          activeParticipantName={activeParticipantName}
                          onSelect={onSelectEntity}
                        />
                      ))
                    )
                  }
                </SubSection>
              </>
            );
          }}
        </CollapsibleSection>

        <CollapsibleSection
          id="production"
          title="Production"
          count={productionCount}
          expanded={expanded.production}
          filterValue={filters.production}
          onToggle={toggleSection}
          onFilterChange={updateFilter}
        >
          {() => {
            const force = filters.production.trim().length > 0;
            return (
              <>
                <SubSection
                  title="Audio"
                  count={filteredAudio.length}
                  forceExpand={force && filteredAudio.length > 0}
                >
                  {() =>
                    filteredAudio.length === 0 ? (
                      <div className="section-empty">None</div>
                    ) : (
                      filteredAudio.map((item) => (
                        <EntityRow
                          key={item.key}
                          entity={item}
                          label={item.title}
                          selectedKey={selectedKey}
                          issueSummaryByKey={issueSummaryByKey}
                          openNoteCountByEntityId={index.openNoteCountByEntityId}
                          unreviewedEntityIds={unreviewedEntityIds}
                          activeParticipantName={activeParticipantName}
                          onSelect={onSelectEntity}
                        />
                      ))
                    )
                  }
                </SubSection>
                <SubSection
                  title="Art"
                  count={filteredArt.length}
                  forceExpand={force && filteredArt.length > 0}
                >
                  {() =>
                    filteredArt.length === 0 ? (
                      <div className="section-empty">None</div>
                    ) : (
                      filteredArt.map((item) => (
                        <div key={item.key} className="tree-group">
                          <EntityRow
                            entity={item}
                            label={item.title}
                            selectedKey={selectedKey}
                            issueSummaryByKey={issueSummaryByKey}
                            openNoteCountByEntityId={index.openNoteCountByEntityId}
                            unreviewedEntityIds={unreviewedEntityIds}
                            activeParticipantName={activeParticipantName}
                            onSelect={onSelectEntity}
                          />
                          <div className="tree-children">
                            {listManifestAssets(index).map((asset) => (
                              <button
                                key={asset.asset_id}
                                type="button"
                                className="tree-row art-sidebar-row"
                                title={`${asset.asset_id} — ${asset.entity_ref} — ${asset.path}`}
                                onClick={() => onSelectArtAsset?.(asset.entity_ref)}
                              >
                                <span className="tree-label">{asset.asset_id}</span>
                                <span className="art-hint">{asset.entity_ref}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))
                    )
                  }
                </SubSection>
              </>
            );
          }}
        </CollapsibleSection>

        <CollapsibleSection
          id="legal"
          title="Legal"
          count={outline.legal.length}
          expanded={expanded.legal}
          filterValue={filters.legal}
          onToggle={toggleSection}
          onFilterChange={updateFilter}
        >
          {() =>
            filteredLegal.length === 0 ? (
              <div className="section-empty">No legal files yet.</div>
            ) : (
              filteredLegal.map((item) => (
                <EntityRow
                  key={item.key}
                  entity={item}
                  label={item.title}
                  selectedKey={selectedKey}
                  issueSummaryByKey={issueSummaryByKey}
                  openNoteCountByEntityId={index.openNoteCountByEntityId}
                  unreviewedEntityIds={unreviewedEntityIds}
                  activeParticipantName={activeParticipantName}
                  onSelect={onSelectEntity}
                />
              ))
            )
          }
        </CollapsibleSection>

        <CollapsibleSection
          id="other"
          title="Other Files"
          count={otherCount}
          expanded={expanded.other}
          filterValue={filters.other}
          onToggle={toggleSection}
          onFilterChange={updateFilter}
        >
          {() =>
            filteredOtherEntities.length === 0 && filteredOtherMd.length === 0 ? (
              <div className="section-empty">No other markdown files.</div>
            ) : (
              <>
                {filteredOtherEntities.map((item) => (
                  <EntityRow
                    key={item.key}
                    entity={item}
                    label={item.title}
                    selectedKey={selectedKey}
                    issueSummaryByKey={issueSummaryByKey}
                    openNoteCountByEntityId={index.openNoteCountByEntityId}
                    unreviewedEntityIds={unreviewedEntityIds}
                    activeParticipantName={activeParticipantName}
                    onSelect={onSelectEntity}
                  />
                ))}
                {filteredOtherMd.map((file) => {
                  const isSel = selectedMarkdownPath === file.path;
                  return (
                    <div key={file.path} className={`tree-row ${isSel ? "selected" : ""}`}>
                      <button
                        type="button"
                        className={`tree-item ${isSel ? "selected" : ""}`}
                        title={file.path}
                        onClick={() => onSelectMarkdown(file.path, false)}
                        onDoubleClick={() => onSelectMarkdown(file.path, true)}
                      >
                        <span className="tree-item-label">{file.path}</span>
                      </button>
                    </div>
                  );
                })}
              </>
            )
          }
        </CollapsibleSection>
      </div>
    </div>
  );
}
