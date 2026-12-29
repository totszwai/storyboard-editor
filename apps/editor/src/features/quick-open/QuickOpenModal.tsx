import { useEffect, useMemo, useRef, useState } from "react";
import type { StoryEntity } from "@storyboard-editor/repo";
import { searchEntitiesFuzzy } from "../explorer/explorerModel.js";

export interface QuickOpenModalProps {
  entities: StoryEntity[];
  onSelectEntity: (entityKey: string, pin: boolean) => void;
  onClose: () => void;
}

export function QuickOpenModal({
  entities,
  onSelectEntity,
  onClose,
}: QuickOpenModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => searchEntitiesFuzzy(entities, query, 40), [entities, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        results.length === 0 ? 0 : (prev - 1 + results.length) % results.length,
      );
      return;
    }
    if (e.key === "Enter" && results[activeIndex]) {
      e.preventDefault();
      onSelectEntity(results[activeIndex].entity.key, true);
      onClose();
    }
  }

  return (
    <div
      className="quick-open-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Quick Open Entity"
      onClick={onClose}
    >
      <div className="quick-open-card" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <input
          ref={inputRef}
          type="text"
          className="quick-open-input"
          placeholder="Jump to any scene, character, location, faction... (fuzzy search)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="quick-open-list">
          {results.length === 0 ? (
            <div className="quick-open-empty">No matching entities.</div>
          ) : (
            results.map(({ entity }, idx) => (
              <button
                key={entity.key}
                type="button"
                className={`quick-open-row ${idx === activeIndex ? "active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onSelectEntity(entity.key, true);
                  onClose();
                }}
              >
                <span className="quick-open-kind">{entity.kind}</span>
                <span className="quick-open-title">{entity.title}</span>
                <span className="quick-open-meta">{entity.id || entity.path}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
