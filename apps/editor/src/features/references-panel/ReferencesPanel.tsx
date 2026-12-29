import type { StoryEntity, StoryIndex } from "@storyboard-editor/repo";

export interface ReferencesPanelProps {
  entity: StoryEntity;
  index: StoryIndex;
  onNavigateId: (typedId: string) => void;
  onSelectKey: (entityKey: string) => void;
}

export function ReferencesPanel({
  entity,
  index,
  onNavigateId,
  onSelectKey,
}: ReferencesPanelProps) {
  const outgoing = index.forwardRefs.get(entity.key) ?? [];
  const incomingById = index.reverseRefs.get(entity.id) ?? [];
  const incomingByKey =
    entity.key !== entity.id ? (index.reverseRefs.get(entity.key) ?? []) : [];
  const incoming = [...incomingById, ...incomingByKey];
  const notes = index.notesByEntityId.get(entity.id) ?? [];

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
              return (
                <button
                  key={edge.toRaw}
                  type="button"
                  className={`chip ${exists ? "" : "dangling"}`}
                  onClick={() => onNavigateId(edge.toRaw)}
                  title={edge.fieldPath}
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

      <div className="tree-group">
        <div className="tree-group-title">Notes ({notes.length})</div>
        {notes.length === 0 ? (
          <div style={{ color: "var(--muted)", fontSize: 12 }}>No notes anchored here.</div>
        ) : (
          notes.map((note) => (
            <div key={note.id} className="note-card">
              <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4 }}>
                <span className={`badge ${note.status === "open" ? "badge-note" : "badge-ok"}`}>
                  {note.status}
                </span>
                <span className="badge">{note.kind}</span>
                <span style={{ color: "var(--muted)", fontSize: 11, marginLeft: "auto" }}>
                  {note.author}
                </span>
              </div>
              {note.anchors
                .filter((a) => a.entity_id === entity.id && (a.field_path || a.quote))
                .map((a, idx) => (
                  <div key={idx} className="entity-path" style={{ marginBottom: 4 }}>
                    {a.field_path ? `@${a.field_path} ` : ""}
                    {a.quote ? `"${a.quote}"` : ""}
                  </div>
                ))}
              <div style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{note.body.trim()}</div>
              {note.replies.length > 0 && (
                <div style={{ marginTop: 6, paddingLeft: 8, borderLeft: "2px solid var(--border)" }}>
                  {note.replies.map((reply, idx) => (
                    <div key={idx} style={{ fontSize: 11, marginTop: 4 }}>
                      <strong>{reply.author}:</strong> {reply.body}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
