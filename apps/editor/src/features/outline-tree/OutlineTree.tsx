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
  onSelect: (entityKey: string) => void;
}

function EntityBadges({
  entity,
  errorCount,
  openNotes,
}: {
  entity: StoryEntity;
  errorCount: number;
  openNotes: number;
}) {
  return (
    <>
      {entity.canonStatus && <span className="badge">{entity.canonStatus}</span>}
      {openNotes > 0 && (
        <span className="badge badge-note" title="Open notes">
          {openNotes} note{openNotes === 1 ? "" : "s"}
        </span>
      )}
      {errorCount > 0 && (
        <span className="badge badge-error" title="Validation issues">
          {errorCount}
        </span>
      )}
    </>
  );
}

function EntityRow({
  entity,
  prefix,
  indent,
  selectedKey,
  errorCountByKey,
  index,
  onSelect,
}: {
  entity: StoryEntity;
  prefix?: string;
  indent: number;
  selectedKey: string | null;
  errorCountByKey: Map<string, number>;
  index: StoryIndex;
  onSelect: (key: string) => void;
}) {
  const errCount = errorCountByKey.get(entity.key) ?? 0;
  const openNotes = index.openNoteCountByEntityId.get(entity.id) ?? 0;
  return (
    <div
      className={`tree-row ${selectedKey === entity.key ? "selected" : ""}`}
      style={{ paddingLeft: 6 + indent * 14 }}
      onClick={() => onSelect(entity.key)}
      title={entity.path}
    >
      {prefix && <span className="tree-num">{prefix}</span>}
      <span className="tree-label">{entity.title}</span>
      <EntityBadges entity={entity} errorCount={errCount} openNotes={openNotes} />
    </div>
  );
}

function ChapterBranch({
  chapter,
  indent,
  selectedKey,
  errorCountByKey,
  index,
  onSelect,
}: {
  chapter: OrderedChapterNode;
  indent: number;
  selectedKey: string | null;
  errorCountByKey: Map<string, number>;
  index: StoryIndex;
  onSelect: (key: string) => void;
}) {
  return (
    <div>
      {chapter.entity ? (
        <div
          className={`tree-row ${selectedKey === chapter.entity.key ? "selected" : ""}`}
          style={{ paddingLeft: 6 + indent * 14 }}
          onClick={() => onSelect(chapter.entity!.key)}
          title={chapter.entity.path}
        >
          <span className="tree-num">Ch {chapter.displayNumber}</span>
          <span className="tree-label">{chapter.entity.title}</span>
          {chapter.draftGenerated && (
            <span className="badge badge-generated" title={chapter.draftPath}>
              draft
            </span>
          )}
          <EntityBadges
            entity={chapter.entity}
            errorCount={errorCountByKey.get(chapter.entity.key) ?? 0}
            openNotes={index.openNoteCountByEntityId.get(chapter.entity.id) ?? 0}
          />
        </div>
      ) : (
        <div className="tree-row" style={{ paddingLeft: 6 + indent * 14 }}>
          <span className="tree-num">Ch {chapter.displayNumber}</span>
          <span className="tree-label">{chapter.chapterId}</span>
          <span className="badge badge-error">missing</span>
        </div>
      )}

      {chapter.scenes.map((scene) =>
        scene.entity ? (
          <EntityRow
            key={`${chapter.chapterId}:${scene.sceneId}`}
            entity={scene.entity}
            prefix={`${scene.displayNumber}.`}
            indent={indent + 1}
            selectedKey={selectedKey}
            errorCountByKey={errorCountByKey}
            index={index}
            onSelect={onSelect}
          />
        ) : (
          <div
            key={`${chapter.chapterId}:${scene.sceneId}`}
            className="tree-row"
            style={{ paddingLeft: 6 + (indent + 1) * 14 }}
          >
            <span className="tree-num">{scene.displayNumber}.</span>
            <span className="tree-label">{scene.sceneId}</span>
            <span className="badge badge-error">missing</span>
          </div>
        ),
      )}

      {chapter.stateDiff && (
        <EntityRow
          entity={chapter.stateDiff}
          prefix="diff"
          indent={indent + 1}
          selectedKey={selectedKey}
          errorCountByKey={errorCountByKey}
          index={index}
          onSelect={onSelect}
        />
      )}
    </div>
  );
}

function BookBranch({
  book,
  indent,
  selectedKey,
  errorCountByKey,
  index,
  onSelect,
}: {
  book: OrderedBookNode;
  indent: number;
  selectedKey: string | null;
  errorCountByKey: Map<string, number>;
  index: StoryIndex;
  onSelect: (key: string) => void;
}) {
  return (
    <div>
      {book.entity ? (
        <EntityRow
          entity={book.entity}
          prefix={`Bk ${book.displayNumber}`}
          indent={indent}
          selectedKey={selectedKey}
          errorCountByKey={errorCountByKey}
          index={index}
          onSelect={onSelect}
        />
      ) : (
        <div className="tree-row" style={{ paddingLeft: 6 + indent * 14 }}>
          <span className="tree-num">Bk {book.displayNumber}</span>
          <span className="tree-label">{book.bookId}</span>
          <span className="badge badge-error">missing</span>
        </div>
      )}

      {book.acts.map((act) => (
        <div key={act.actId}>
          <div
            className="tree-row"
            style={{ paddingLeft: 6 + (indent + 1) * 14, cursor: "default", opacity: 0.85 }}
          >
            <span className="tree-num">Act {act.displayNumber}</span>
            <span className="tree-label">{act.title}</span>
          </div>
          {act.chapters.map((chapter) => (
            <ChapterBranch
              key={chapter.chapterId}
              chapter={chapter}
              indent={indent + 2}
              selectedKey={selectedKey}
              errorCountByKey={errorCountByKey}
              index={index}
              onSelect={onSelect}
            />
          ))}
        </div>
      ))}

      {book.chapters.map((chapter) => (
        <ChapterBranch
          key={chapter.chapterId}
          chapter={chapter}
          indent={indent + 1}
          selectedKey={selectedKey}
          errorCountByKey={errorCountByKey}
          index={index}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

function FlatGroup({
  title,
  items,
  selectedKey,
  errorCountByKey,
  index,
  onSelect,
}: {
  title: string;
  items: StoryEntity[];
  selectedKey: string | null;
  errorCountByKey: Map<string, number>;
  index: StoryIndex;
  onSelect: (key: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="tree-group">
      <div className="tree-group-title">
        {title} ({items.length})
      </div>
      {items.map((item) => (
        <EntityRow
          key={item.key}
          entity={item}
          indent={0}
          selectedKey={selectedKey}
          errorCountByKey={errorCountByKey}
          index={index}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

export function OutlineTree({
  outline,
  index,
  selectedKey,
  errorCountByKey,
  onSelect,
}: OutlineTreeProps) {
  return (
    <div className="pane-scroll">
      {outline.series.length > 0 && (
        <div className="tree-group">
          <div className="tree-group-title">Outline</div>
          {outline.series.map((s) => (
            <div key={s.entity.key}>
              <EntityRow
                entity={s.entity}
                indent={0}
                selectedKey={selectedKey}
                errorCountByKey={errorCountByKey}
                index={index}
                onSelect={onSelect}
              />
              {s.books.map((book) => (
                <BookBranch
                  key={book.bookId}
                  book={book}
                  indent={1}
                  selectedKey={selectedKey}
                  errorCountByKey={errorCountByKey}
                  index={index}
                  onSelect={onSelect}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      {outline.unplacedBooks.length > 0 && (
        <div className="tree-group">
          <div className="tree-group-title">Books ({outline.unplacedBooks.length})</div>
          {outline.unplacedBooks.map((book) => (
            <BookBranch
              key={book.bookId}
              book={book}
              indent={0}
              selectedKey={selectedKey}
              errorCountByKey={errorCountByKey}
              index={index}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}

      {outline.unplacedChapters.length > 0 && (
        <div className="tree-group">
          <div className="tree-group-title">Unplaced Chapters ({outline.unplacedChapters.length})</div>
          {outline.unplacedChapters.map((chapter) => (
            <ChapterBranch
              key={chapter.chapterId}
              chapter={chapter}
              indent={0}
              selectedKey={selectedKey}
              errorCountByKey={errorCountByKey}
              index={index}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}

      <FlatGroup
        title="Unplaced Passages"
        items={outline.unplacedScenes}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Characters"
        items={outline.characters}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Locations"
        items={outline.locations}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Factions"
        items={outline.factions}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Tech & Props"
        items={outline.techAndProps}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Audio"
        items={outline.audio}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Art"
        items={outline.art}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Legal & IP"
        items={outline.legal}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
      <FlatGroup
        title="Other"
        items={outline.other}
        selectedKey={selectedKey}
        errorCountByKey={errorCountByKey}
        index={index}
        onSelect={onSelect}
      />
    </div>
  );
}
