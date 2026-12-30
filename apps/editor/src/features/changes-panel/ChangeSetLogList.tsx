import { useState } from "react";
import {
  getUndeliveredParticipantIds,
  type ChangeSetLogEntry,
  type ParticipantConfig,
} from "@storyboard-editor/changes";
import "./changesPanel.css";

export interface ChangeSetLogListProps {
  entries: ChangeSetLogEntry[];
  participants: ParticipantConfig[];
  fallbackNotifyIds: string[];
  canDelete: boolean;
  emptyText: string;
  onResendChangeSet: (entry: ChangeSetLogEntry, notifyIds: string[]) => Promise<void>;
  onDeleteChangeSet?: (entry: ChangeSetLogEntry) => Promise<void>;
}

function targetsOf(entry: ChangeSetLogEntry): string[] {
  return entry.payload.notify && entry.payload.notify.length > 0 ? entry.payload.notify : ["fable"];
}

export function isUndelivered(entry: ChangeSetLogEntry): boolean {
  return getUndeliveredParticipantIds(entry).length > 0;
}

export function ChangeSetLogList({
  entries,
  participants,
  fallbackNotifyIds,
  canDelete,
  emptyText,
  onResendChangeSet,
  onDeleteChangeSet,
}: ChangeSetLogListProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  if (entries.length === 0) return <div className="changes-empty-inline">{emptyText}</div>;

  async function run(id: string, action: () => Promise<void>) {
    setBusyId(id);
    try {
      await action();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="changeset-log-list">
      {entries.map((entry) => {
        const targets = targetsOf(entry);
        const deliveryByParticipant = new Map((entry.deliveries ?? []).map((d) => [d.participantId, d]));
        const undeliveredIds = getUndeliveredParticipantIds(entry);
        const knownIds = new Set(participants.map((p) => p.id));
        const resendTargets = undeliveredIds.filter((id) => knownIds.has(id));
        const resendIds = resendTargets.length > 0 ? resendTargets : fallbackNotifyIds;
        const busy = busyId === entry.payload.id;

        return (
          <div key={entry.payload.id} className="changeset-log-row">
            <div className="changeset-log-main">
              <strong>{entry.payload.id}</strong>
              <div className="muted-label">
                {new Date(entry.payload.created_at).toLocaleString()} · {entry.payload.changes.length} change(s) ·
                notify: {targets.join(", ")}
              </div>
              <div className="changeset-delivery-badges">
                {targets.map((targetId) => {
                  const delivery = deliveryByParticipant.get(targetId);
                  if (delivery?.status === "sent") {
                    return (
                      <span key={targetId} className="changeset-delivery-badge changeset-delivery-sent">
                        {targetId}: Sent ({delivery.httpStatus ?? 200})
                      </span>
                    );
                  }
                  if (delivery?.status === "failed") {
                    return (
                      <span
                        key={targetId}
                        className="changeset-delivery-badge changeset-delivery-failed"
                        title={delivery.error}
                      >
                        {targetId}: Failed
                      </span>
                    );
                  }
                  return (
                    <span key={targetId} className="changeset-delivery-badge changeset-delivery-pending">
                      {targetId}: {delivery?.status === "skipped" ? "Skipped" : "Pending"}
                    </span>
                  );
                })}
              </div>
              {entry.payload.summary_note && <div className="changeset-log-note">{entry.payload.summary_note}</div>}
            </div>
            <div className="changeset-log-actions">
              {undeliveredIds.length === 0 ? (
                <span className="changeset-delivered-badge">Delivered</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={busy || resendIds.length === 0}
                  onClick={() => run(entry.payload.id, () => onResendChangeSet(entry, resendIds))}
                >
                  {busy ? "Working…" : "Resend"}
                </button>
              )}
              {onDeleteChangeSet && (
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={busy || !canDelete}
                  onClick={() => {
                    const ok = window.confirm(
                      `Delete change-set ${entry.payload.id} from the log? This removes its file and delivery record.`,
                    );
                    if (ok) void run(entry.payload.id, () => onDeleteChangeSet(entry));
                  }}
                >
                  Delete
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
