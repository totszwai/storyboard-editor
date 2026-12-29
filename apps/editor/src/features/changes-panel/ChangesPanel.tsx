import type { PendingChangesState } from "@storyboard-editor/changes";

export interface ChangesPanelProps {
  pending: PendingChangesState;
  onSelectEntityId: (entityId: string) => void;
  onDiscard: () => void;
}

function formatVal(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value.length > 32 ? `"${value.slice(0, 32)}…"` : `"${value}"`;
  const str = JSON.stringify(value);
  return str.length > 36 ? `${str.slice(0, 36)}…` : str;
}

export function ChangesPanel({ pending, onSelectEntityId, onDiscard }: ChangesPanelProps) {
  if (pending.items.length === 0) {
    return <div className="changes-empty">No unsaved changes.</div>;
  }

  return (
    <div className="changes-drawer">
      <div className="changes-header">
        <strong>Unsaved changes ({pending.items.length})</strong>
        <button type="button" className="btn btn-xs" onClick={onDiscard}>
          Discard all
        </button>
      </div>
      <div className="changes-list">
        {pending.items.map((item, idx) => (
          <div
            key={idx}
            className="change-row"
            onClick={() => onSelectEntityId(item.entity_id)}
          >
            {item.op === "move" ? (
              <>
                <span className="badge">move</span>
                <span className="change-entity">{item.entity_id}</span>
                <span className="change-detail">
                  {item.from_parent}[{item.from_index}] → {item.to_parent}[{item.to_index}]
                </span>
              </>
            ) : (
              <>
                <span className="badge">edit</span>
                <span className="change-entity">{item.entity_id}</span>
                <span className="change-detail">
                  {item.field_path}: {formatVal(item.before)} → {formatVal(item.after)}
                </span>
              </>
            )}
          </div>
        ))}
      </div>
      {pending.reviewFlags.length > 0 && (
        <div className="changes-flags">
          <span className="changes-flags-label">Continuity review flags:</span>
          {pending.reviewFlags.map((flag) => (
            <span key={flag} className="badge badge-warn">
              {flag}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
