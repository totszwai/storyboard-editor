import { useState } from "react";
import type {
  OrderedChapterNode,
  StoryEntity,
  StoryIndex,
  StoryOutline,
} from "@storyboard-editor/repo";

export interface SceneBoardProps {
  outline: StoryOutline;
  index: StoryIndex;
  selectedKey: string | null;
  onSelectEntity: (key: string) => void;
  onMoveScene: (sceneId: string, toChapterId: string | "unplaced", toIndex: number) => void;
}

const POV_COLORS = ["#6aa3ff", "#49c98d", "#e3a64b", "#c97bff", "#f06e6e", "#4fc4d6"];

function povColor(pov?: string): string {
  if (!pov) return "var(--border)";
  let hash = 0;
  for (let i = 0; i < pov.length; i++) {
    hash = (hash * 31 + pov.charCodeAt(i)) | 0;
  }
  return POV_COLORS[Math.abs(hash) % POV_COLORS.length];
}

interface BoardColumn {
  id: string;
  label: string;
  subtitle: string;
  scenes: Array<{ id: string; title: string; entity?: StoryEntity }>;
}

function collectColumns(outline: StoryOutline): BoardColumn[] {
  const columns: BoardColumn[] = [];

  const pushChapter = (ch: OrderedChapterNode, subtitle: string) => {
    columns.push({
      id: ch.chapterId,
      label: `Ch ${ch.displayNumber}: ${ch.entity?.title ?? ch.chapterId}`,
      subtitle,
      scenes: ch.scenes.map((sc) => ({
        id: sc.sceneId,
        title: sc.entity?.title ?? sc.sceneId,
        entity: sc.entity,
      })),
    });
  };

  for (const s of outline.series) {
    for (const book of s.books) {
      const bookLabel = `Book ${book.displayNumber}: ${book.entity?.title ?? book.bookId}`;
      for (const act of book.acts) {
        for (const ch of act.chapters) {
          pushChapter(ch, `${bookLabel} · Act ${act.displayNumber}`);
        }
      }
      for (const ch of book.chapters) {
        pushChapter(ch, bookLabel);
      }
    }
  }

  for (const book of outline.unplacedBooks) {
    const bookLabel = book.entity?.title ?? book.bookId;
    for (const act of book.acts) {
      for (const ch of act.chapters) pushChapter(ch, bookLabel);
    }
    for (const ch of book.chapters) pushChapter(ch, bookLabel);
  }

  for (const ch of outline.unplacedChapters) {
    pushChapter(ch, "Unplaced chapter");
  }

  columns.push({
    id: "unplaced",
    label: "Unplaced Passages",
    subtitle: "brainstorm / unassigned",
    scenes: outline.unplacedScenes.map((sc) => ({
      id: sc.id,
      title: sc.title,
      entity: sc,
    })),
  });

  return columns;
}

export function SceneBoard({
  outline,
  selectedKey,
  onSelectEntity,
  onMoveScene,
}: SceneBoardProps) {
  const [dragSceneId, setDragSceneId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ colId: string; index: number } | null>(null);

  const columns = collectColumns(outline);

  function handleDrop(colId: string, toIndex: number) {
    if (dragSceneId) {
      onMoveScene(dragSceneId, colId === "unplaced" ? "unplaced" : colId, toIndex);
    }
    setDragSceneId(null);
    setDropTarget(null);
  }

  return (
    <div className="scene-board">
      {columns.map((col) => {
        const isColOver = dropTarget?.colId === col.id && dropTarget.index === col.scenes.length;
        return (
          <div
            key={col.id}
            className={`board-col ${col.id === "unplaced" ? "board-col-unplaced" : ""} ${isColOver ? "board-drop-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDropTarget({ colId: col.id, index: col.scenes.length });
            }}
            onDrop={(e) => {
              e.preventDefault();
              handleDrop(col.id, col.scenes.length);
            }}
          >
            <div className="board-col-header">
              <div className="board-col-title">{col.label}</div>
              <div className="board-col-sub">
                {col.subtitle} · {col.scenes.length}
              </div>
            </div>
            <div className="board-col-body">
              {col.scenes.map((sc, idx) => {
                const pov = typeof sc.entity?.data.pov === "string" ? sc.entity.data.pov : undefined;
                const isCardOver = dropTarget?.colId === col.id && dropTarget.index === idx;
                const isSelected = sc.entity?.key === selectedKey;

                return (
                  <div
                    key={sc.id}
                    draggable
                    className={`board-card ${isSelected ? "selected" : ""} ${isCardOver ? "board-card-drop-before" : ""}`}
                    style={{ borderLeftColor: povColor(pov) }}
                    onDragStart={(e) => {
                      setDragSceneId(sc.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", sc.id);
                    }}
                    onDragEnd={() => {
                      setDragSceneId(null);
                      setDropTarget(null);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDropTarget({ colId: col.id, index: idx });
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleDrop(col.id, idx);
                    }}
                    onClick={() => {
                      if (sc.entity) onSelectEntity(sc.entity.key);
                    }}
                  >
                    <div className="board-card-title">{sc.title}</div>
                    <div className="board-card-meta">
                      <span>{sc.id}</span>
                      {pov && <span className="board-card-pov">{pov}</span>}
                    </div>
                  </div>
                );
              })}
              {col.scenes.length === 0 && (
                <div className="board-empty">Drop scene here</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
