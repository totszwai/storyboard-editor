import { useState } from "react";
import type {
  OrderedBookNode,
  OrderedChapterNode,
  StoryEntity,
  StoryIndex,
  StoryOutline,
} from "@storyboard-editor/repo";

export interface OutlineTreeProps {
  outline: StoryOutline;
  index: StoryIndex;
  selectedKey: string | null;
  errorCountByKey: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  onSelect: (key: string) => void;
  onReorderBook: (seriesId: string, bookId: string, toIndex: number) => void;
  onMoveChapter: (chapterId: string, toBookId: string, toActId: string | undefined, toIndex: number) => void;
}

type DragPayload =
  | { type: "book"; seriesId: string; bookId: string }
  | { type: "chapter"; chapterId: string };

function TreeNodeButton({
  entity,
  label,
  selectedKey,
  errorCountByKey,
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
  errorCountByKey: Map<string, number>;
  openNoteCountByEntityId: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  onSelect: (key: string) => void;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  actions?: React.ReactNode;
  caret?: React.ReactNode;
}) {
  const key = entity?.key;
  const isSelected = Boolean(key && key === selectedKey);
  const errCount = key ? (errorCountByKey.get(key) ?? 0) : 0;
  const noteCount = entity?.id ? (openNoteCountByEntityId.get(entity.id) ?? 0) : 0;
  const isUnreviewed = Boolean(entity?.id && unreviewedEntityIds?.has(entity.id));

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
        onClick={() => key && onSelect(key)}
        title={entity ? entity.path : `Missing entity: ${label}`}
      >
        <span className="tree-item-label">{label}</span>
        {isUnreviewed && (
          <span
            className="badge badge-unrev"
            title={`Unreviewed by ${activeParticipantName ?? "participant"}`}
          >
            unrev
          </span>
        )}
        {noteCount > 0 && (
          <span className="badge badge-note" title={`${noteCount} open note(s)`}>
            {noteCount}
          </span>
        )}
        {errCount > 0 && (
          <span className="badge badge-err" title={`${errCount} issue(s)`}>
            {errCount}
          </span>
        )}
      </button>
      {actions && <span className="tree-actions">{actions}</span>}
    </div>
  );
}

function CollapseToggle({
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

function TreeSection({ title, children }: { title: string; children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="tree-section">
      <button
        type="button"
        className="tree-section-title"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
      >
        <span className="tree-caret">{collapsed ? "▸" : "▾"}</span>
        {title}
      </button>
      {!collapsed && children}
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
  errorCountByKey,
  openNoteCountByEntityId,
  unreviewedEntityIds,
  activeParticipantName,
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
  errorCountByKey: Map<string, number>;
  openNoteCountByEntityId: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  onSelect: (key: string) => void;
  drag: DragPayload | null;
  setDrag: (d: DragPayload | null) => void;
  onMoveChapter: (chapterId: string, toBookId: string, toActId: string | undefined, toIndex: number) => void;
}) {
  const title = chapter.entity?.title ?? chapter.chapterId;
  const label = chapter.displayNumber > 0 ? `Ch ${chapter.displayNumber}: ${title}` : title;
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div>
      <TreeNodeButton
        entity={chapter.entity}
        label={label}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNoteCountByEntityId}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
        draggable={Boolean(chapter.entity)}
        onDragStart={() => setDrag({ type: "chapter", chapterId: chapter.chapterId })}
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
        caret={
          <CollapseToggle
            collapsed={collapsed}
            hasChildren={chapter.scenes.length > 0}
            onToggle={() => setCollapsed(!collapsed)}
          />
        }
        actions={
          bookId && totalChapters > 1 ? (
            <>
              {chapterIdx > 0 && (
                <button
                  type="button"
                  className="tree-move-btn"
                  title="Move chapter up"
                  onClick={() => onMoveChapter(chapter.chapterId, bookId, actId, chapterIdx - 1)}
                >
                  ↑
                </button>
              )}
              {chapterIdx < totalChapters - 1 && (
                <button
                  type="button"
                  className="tree-move-btn"
                  title="Move chapter down"
                  onClick={() => onMoveChapter(chapter.chapterId, bookId, actId, chapterIdx + 1)}
                >
                  ↓
                </button>
              )}
            </>
          ) : undefined
        }
      />
      {!collapsed && chapter.scenes.length > 0 && (
        <div className="tree-indent">
          {chapter.scenes.map((scene) => (
            <TreeNodeButton
              key={scene.sceneId}
              entity={scene.entity}
              label={`${scene.displayNumber}. ${scene.entity?.title ?? scene.sceneId}`}
              selectedKey={selectedKey}
              errorCountByKey={errorCountByKey}
              openNoteCountByEntityId={openNoteCountByEntityId}
              unreviewedEntityIds={unreviewedEntityIds}
              activeParticipantName={activeParticipantName}
              onSelect={onSelect}
            />
          ))}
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
  errorCountByKey,
  openNoteCountByEntityId,
  unreviewedEntityIds,
  activeParticipantName,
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
  errorCountByKey: Map<string, number>;
  openNoteCountByEntityId: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  onSelect: (key: string) => void;
  drag: DragPayload | null;
  setDrag: (d: DragPayload | null) => void;
  onReorderBook: (seriesId: string, bookId: string, toIndex: number) => void;
  onMoveChapter: (chapterId: string, toBookId: string, toActId: string | undefined, toIndex: number) => void;
}) {
  const title = book.entity?.title ?? book.bookId;
  const label = book.displayNumber > 0 ? `Book ${book.displayNumber}: ${title}` : title;
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div>
      <TreeNodeButton
        entity={book.entity}
        label={label}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNoteCountByEntityId}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
        draggable={Boolean(seriesId && book.entity)}
        onDragStart={() => {
          if (seriesId) setDrag({ type: "book", seriesId, bookId: book.bookId });
        }}
        onDragOver={(e) => {
          if (drag?.type === "book" && seriesId && drag.seriesId === seriesId) {
            e.preventDefault();
          } else if (drag?.type === "chapter" && book.acts.length === 0) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          if (drag?.type === "book" && seriesId && drag.seriesId === seriesId) {
            e.preventDefault();
            onReorderBook(seriesId, drag.bookId, bookIdx);
            setDrag(null);
          } else if (drag?.type === "chapter" && book.acts.length === 0) {
            e.preventDefault();
            onMoveChapter(drag.chapterId, book.bookId, undefined, book.chapters.length);
            setDrag(null);
          }
        }}
        actions={
          seriesId && totalBooks > 1 ? (
            <>
              {bookIdx > 0 && (
                <button
                  type="button"
                  className="tree-move-btn"
                  title="Move book up"
                  onClick={() => onReorderBook(seriesId, book.bookId, bookIdx - 1)}
                >
                  ↑
                </button>
              )}
              {bookIdx < totalBooks - 1 && (
                <button
                  type="button"
                  className="tree-move-btn"
                  title="Move book down"
                  onClick={() => onReorderBook(seriesId, book.bookId, bookIdx + 1)}
                >
                  ↓
                </button>
              )}
            </>
          ) : undefined
        }
        caret={
          <CollapseToggle
            collapsed={collapsed}
            hasChildren={book.acts.length > 0 || book.chapters.length > 0}
            onToggle={() => setCollapsed(!collapsed)}
          />
        }
      />
      {!collapsed && (
      <div className="tree-indent">
        {book.acts.map((act) => (
          <div key={act.actId}>
            <div
              className="tree-act-label"
              onDragOver={(e) => {
                if (drag?.type === "chapter") e.preventDefault();
              }}
              onDrop={(e) => {
                if (drag?.type === "chapter") {
                  e.preventDefault();
                  onMoveChapter(drag.chapterId, book.bookId, act.actId, act.chapters.length);
                  setDrag(null);
                }
              }}
            >
              Act {act.displayNumber}: {act.title}
            </div>
            <div className="tree-indent">
              {act.chapters.map((ch, idx) => (
                <ChapterSubtree
                  key={ch.chapterId}
                  chapter={ch}
                  bookId={book.bookId}
                  actId={act.actId}
                  chapterIdx={idx}
                  totalChapters={act.chapters.length}
                  selectedKey={selectedKey}
                  errorCountByKey={errorCountByKey}
                  openNoteCountByEntityId={openNoteCountByEntityId}
                  unreviewedEntityIds={unreviewedEntityIds}
                  activeParticipantName={activeParticipantName}
                  onSelect={onSelect}
                  drag={drag}
                  setDrag={setDrag}
                  onMoveChapter={onMoveChapter}
                />
              ))}
            </div>
          </div>
        ))}
        {book.chapters.map((ch, idx) => (
          <ChapterSubtree
            key={ch.chapterId}
            chapter={ch}
            bookId={book.bookId}
            chapterIdx={idx}
            totalChapters={book.chapters.length}
            selectedKey={selectedKey}
            errorCountByKey={errorCountByKey}
            openNoteCountByEntityId={openNoteCountByEntityId}
            unreviewedEntityIds={unreviewedEntityIds}
            activeParticipantName={activeParticipantName}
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

function EntityGroup({
  title,
  entities,
  selectedKey,
  errorCountByKey,
  openNoteCountByEntityId,
  unreviewedEntityIds,
  activeParticipantName,
  onSelect,
}: {
  title: string;
  entities: StoryEntity[];
  selectedKey: string | null;
  errorCountByKey: Map<string, number>;
  openNoteCountByEntityId: Map<string, number>;
  unreviewedEntityIds?: Set<string>;
  activeParticipantName?: string;
  onSelect: (key: string) => void;
}) {
  if (entities.length === 0) return null;
  return (
    <TreeSection title={`${title} (${entities.length})`}>
      {entities.map((entity) => (
        <TreeNodeButton
          key={entity.key}
          entity={entity}
          label={entity.title}
          selectedKey={selectedKey}
          errorCountByKey={errorCountByKey}
          openNoteCountByEntityId={openNoteCountByEntityId}
          unreviewedEntityIds={unreviewedEntityIds}
          activeParticipantName={activeParticipantName}
          onSelect={onSelect}
        />
      ))}
    </TreeSection>
  );
}

export function OutlineTree({
  outline,
  index,
  selectedKey,
  errorCountByKey,
  unreviewedEntityIds,
  activeParticipantName,
  onSelect,
  onReorderBook,
  onMoveChapter,
}: OutlineTreeProps) {
  const [drag, setDrag] = useState<DragPayload | null>(null);
  const openNotes = index.openNoteCountByEntityId;

  return (
    <div className="pane-scroll">
      {outline.series.length > 0 && (
        <TreeSection title="Story Outline">
          {outline.series.map((s) => (
            <div key={s.entity.key}>
              <TreeNodeButton
                entity={s.entity}
                label={s.entity.title}
                selectedKey={selectedKey}
                errorCountByKey={errorCountByKey}
                openNoteCountByEntityId={openNotes}
                unreviewedEntityIds={unreviewedEntityIds}
                activeParticipantName={activeParticipantName}
                onSelect={onSelect}
              />
              <div className="tree-indent">
                {s.books.map((book, idx) => (
                  <BookSubtree
                    key={book.bookId}
                    book={book}
                    seriesId={s.entity.id}
                    bookIdx={idx}
                    totalBooks={s.books.length}
                    selectedKey={selectedKey}
                    errorCountByKey={errorCountByKey}
                    openNoteCountByEntityId={openNotes}
                    unreviewedEntityIds={unreviewedEntityIds}
                    activeParticipantName={activeParticipantName}
                    onSelect={onSelect}
                    drag={drag}
                    setDrag={setDrag}
                    onReorderBook={onReorderBook}
                    onMoveChapter={onMoveChapter}
                  />
                ))}
              </div>
            </div>
          ))}
        </TreeSection>
      )}

      {outline.unplacedBooks.length > 0 && (
        <TreeSection title="Books">
          {outline.unplacedBooks.map((book, idx) => (
            <BookSubtree
              key={book.bookId}
              book={book}
              bookIdx={idx}
              totalBooks={outline.unplacedBooks.length}
              selectedKey={selectedKey}
              errorCountByKey={errorCountByKey}
              openNoteCountByEntityId={openNotes}
              unreviewedEntityIds={unreviewedEntityIds}
              activeParticipantName={activeParticipantName}
              onSelect={onSelect}
              drag={drag}
              setDrag={setDrag}
              onReorderBook={onReorderBook}
              onMoveChapter={onMoveChapter}
            />
          ))}
        </TreeSection>
      )}

      {outline.unplacedChapters.length > 0 && (
        <TreeSection title="Unplaced Chapters">
          {outline.unplacedChapters.map((ch, idx) => (
            <ChapterSubtree
              key={ch.chapterId}
              chapter={ch}
              chapterIdx={idx}
              totalChapters={outline.unplacedChapters.length}
              selectedKey={selectedKey}
              errorCountByKey={errorCountByKey}
              openNoteCountByEntityId={openNotes}
              unreviewedEntityIds={unreviewedEntityIds}
              activeParticipantName={activeParticipantName}
              onSelect={onSelect}
              drag={drag}
              setDrag={setDrag}
              onMoveChapter={onMoveChapter}
            />
          ))}
        </TreeSection>
      )}

      <EntityGroup
        title="Unplaced Passages"
        entities={outline.unplacedScenes}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Characters"
        entities={outline.characters}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Locations"
        entities={outline.locations}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Factions"
        entities={outline.factions}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Mechs & Props"
        entities={outline.techAndProps}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Audio"
        entities={outline.audio}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Art"
        entities={outline.art}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Legal & Rights"
        entities={outline.legal}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
      <EntityGroup
        title="Other"
        entities={outline.other}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        openNoteCountByEntityId={openNotes}
        unreviewedEntityIds={unreviewedEntityIds}
        activeParticipantName={activeParticipantName}
        onSelect={onSelect}
      />
    </div>
  );
}
