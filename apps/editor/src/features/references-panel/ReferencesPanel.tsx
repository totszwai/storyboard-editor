import type { ReactNode } from "react";
import { canCreateStubSheet, type StoryEntity, type StoryIndex } from "@storyboard-editor/repo";

export interface ReferencesPanelProps {
  entity: StoryEntity;
  index: StoryIndex;
  onNavigateId: (typedId: string) => void;
  onSelectKey: (entityKey: string) => void;
  onCreateSheet?: (targetId: string) => void;
  children?: ReactNode;
}

export function ReferencesPanel({
  entity,
  index,
  onNavigateId,
  onSelectKey,
  onCreateSheet,
  children,
}: ReferencesPanelProps) {
  const outgoing = index.forwardRefs.get(entity.key) ?? [];
  const incomingById = index.reverseRefs.get(entity.id) ?? [];
  const incomingByKey =
    entity.key !== entity.id ? (index.reverseRefs.get(entity.key) ?? []) : [];
  const incoming = [...incomingById, ...incomingByKey];

  const uniqueOutgoing = Array.from(new Map(outgoing.map((e) => [e.toRaw, e])).values());

  return (
    <div className="pane-scroll">
      <div className="tree-group">
        <div className="tree-group-title">References ({uniqueOutgoing.length})</div>
        {uniqueOutgoing.length === 0 ? (
          <div style={{ color: "var(--muted)", fontSize: 12 }}>No outgoing IDs.</div>
        ) : (
          <div className="form-array">
            {uniqueOutgoing.map((edge) => {
              const exists =
                index.entitiesById.has(edge.toBaseId) || index.subEntityOwners.has(edge.toBaseId);
              const canCreate =
                !exists && Boolean(onCreateSheet) && canCreateStubSheet(edge.toBaseId);
              return (
                <button
                  key={edge.toRaw}
                  type="button"
                  className={`chip ${exists ? "" : "dangling"}`}
                  onClick={() => onNavigateId(edge.toRaw)}
                  onDoubleClick={canCreate ? () => onCreateSheet?.(edge.toBaseId) : undefined}
                  title={canCreate ? `${edge.fieldPath} — double-click to create this sheet` : edge.fieldPath}
                >
                  {edge.toRaw}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="tree-group">
        <div className="tree-group-title">Referenced by ({incoming.length})</div>
        {incoming.length === 0 ? (
          <div style={{ color: "var(--muted)", fontSize: 12 }}>Nothing references this entity yet.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {incoming.map((edge, idx) => {
              const source = index.entitiesByKey.get(edge.fromKey);
              return (
                <div
                  key={`${edge.fromKey}:${edge.fieldPath}:${idx}`}
                  className="tree-row"
                  onClick={() => onSelectKey(edge.fromKey)}
                  title={edge.fromPath}
                >
                  <span className="tree-label">{source?.title ?? edge.fromId}</span>
                  <span className="entity-path">{edge.fieldPath}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {children}
    </div>
  );
}
