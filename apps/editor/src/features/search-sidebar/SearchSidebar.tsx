import { useMemo, useState } from "react";
import type { StoryEntity } from "@storyboard-editor/repo";
import { searchEntitiesFuzzy } from "../explorer/explorerModel.js";

export interface SearchSidebarProps {
  entities: StoryEntity[];
  selectedKey: string | null;
  onSelectEntity: (key: string, pin: boolean) => void;
}

export function SearchSidebar({
  entities,
  selectedKey,
  onSelectEntity,
}: SearchSidebarProps) {
  const [query, setQuery] = useState("");

  const grouped = useMemo(() => {
    const matches = searchEntitiesFuzzy(entities, query, 100);
    const byKind = new Map<string, StoryEntity[]>();
    for (const { entity } of matches) {
      const list = byKind.get(entity.kind) ?? [];
      list.push(entity);
      byKind.set(entity.kind, list);
    }
    return Array.from(byKind.entries());
  }, [entities, query]);

  const totalMatches = grouped.reduce((sum, [, items]) => sum + items.length, 0);

  return (
    <div className="sidebar-view">
      <div className="sidebar-header">
        <span>SEARCH</span>
        <span className="sidebar-count">{totalMatches}</span>
      </div>
      <div className="search-sidebar-box">
        <input
          type="text"
          className="section-filter-input"
          placeholder="Search title, ID, alias, path..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="pane-scroll">
        {grouped.length === 0 ? (
          <div className="empty-state">No entities match "{query}".</div>
        ) : (
          grouped.map(([kind, items]) => (
            <div key={kind} className="search-group">
              <div className="search-group-title">
                <span>{kind}</span>
                <span className="section-count">{items.length}</span>
              </div>
              {items.map((entity) => (
                <button
                  key={entity.key}
                  type="button"
                  className={`tree-item ${entity.key === selectedKey ? "selected" : ""}`}
                  title={entity.path}
                  onClick={() => onSelectEntity(entity.key, false)}
                  onDoubleClick={() => onSelectEntity(entity.key, true)}
                >
                  <span className="tree-item-label">{entity.title}</span>
                  <span className="search-item-id">{entity.id}</span>
                </button>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
