import { useEffect, useState, type ReactNode } from "react";
import "./changesPanel.css";
import {
  getUndeliveredParticipantIds,
  isEditChangeItem,
  isMoveChangeItem,
  isNoteChangeItem,
  mergePendingChanges,
  type ChangeSetLogEntry,
  type EditChangeItem,
  type EntityDiffSummary,
  type MoveChangeItem,
  type ParticipantConfig,
  type PendingChangesState,
  type WebhookDeliveryResult,
} from "@storyboard-editor/changes";

export interface ChangesPanelProps {
  participants: ParticipantConfig[];
  activeParticipantId: string;
  onChangeActiveParticipant: (id: string) => void;
  diffs: EntityDiffSummary[];
  loadingDiffs: boolean;
  unsavedPending: PendingChangesState;
  persistedPending: PendingChangesState;
  changeSetLog: ChangeSetLogEntry[];
  lastDeliveries: WebhookDeliveryResult[];
  lastSummaryNote: string;
  canWriteRepo: boolean;
  isDesktop: boolean;
  isGitRepo: boolean;
  hasUnsavedEdits: boolean;
  onSelectEntityId: (entityId: string) => void;
  onDiscardUnsaved: () => void;
  onMarkReviewed: (participantId: string, entityIds: string[]) => Promise<void>;
  onNotifyUpdate: (notifyIds: string[], summaryNote: string) => Promise<void>;
  onResendChangeSet: (entry: ChangeSetLogEntry, notifyIds: string[]) => Promise<void>;
  onCommit: (message: string) => Promise<{ ok: boolean; output: string }>;
  onOpenParticipants: () => void;
}

function formatVal(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return `"${value}"`;
  return JSON.stringify(value);
}

export function ChangesPanel({
  participants,
  activeParticipantId,
  onChangeActiveParticipant,
  diffs,
  loadingDiffs,
  unsavedPending,
  persistedPending,
  changeSetLog,
  lastDeliveries,
  lastSummaryNote,
  canWriteRepo,
  isDesktop,
  isGitRepo,
  hasUnsavedEdits,
  onSelectEntityId,
  onDiscardUnsaved,
  onMarkReviewed,
  onNotifyUpdate,
  onResendChangeSet,
  onCommit,
  onOpenParticipants,
}: ChangesPanelProps) {
  const [selectedNotifyIds, setSelectedNotifyIds] = useState<string[]>(() => {
    const enabled = participants.filter((p) => p.enabled).map((p) => p.id);
    return enabled.length > 0 ? enabled : ["fable"];
  });
  const [summaryNote, setSummaryNote] = useState("");
  const [selectedReviewIds, setSelectedReviewIds] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [committing, setCommitting] = useState(false);
  const [commitStatus, setCommitStatus] = useState<{ ok: boolean; output: string } | null>(null);
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [notifyOpen, setNotifyOpen] = useState(true);
  const [logOpen, setLogOpen] = useState(true);

  useEffect(() => {
    const validIds = new Set(participants.map((p) => p.id));
    setSelectedNotifyIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      const enabled = participants.filter((p) => p.enabled).map((p) => p.id);
      return enabled.length > 0 ? enabled : participants.slice(0, 1).map((p) => p.id);
    });
  }, [participants]);

  useEffect(() => {
    if (lastSummaryNote && !commitMessage) {
      setCommitMessage(lastSummaryNote);
    }
  }, [lastSummaryNote, commitMessage]);

  const activeParticipant =
    participants.find((p) => p.id === activeParticipantId) ?? participants[0];

  const combinedPending = mergePendingChanges(persistedPending, unsavedPending);
  const allPendingEdits: EditChangeItem[] = combinedPending.items.filter(isEditChangeItem);
  const allPendingMoves: MoveChangeItem[] = combinedPending.items.filter(isMoveChangeItem);
  const allPendingNotes: EditChangeItem[] = combinedPending.items.filter(isNoteChangeItem);
  const allReviewFlags = combinedPending.reviewFlags;

  function toggleNotify(id: string) {
    setSelectedNotifyIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleReviewSelect(entityId: string) {
    setSelectedReviewIds((prev) => {
      const next = new Set(prev);
      if (next.has(entityId)) next.delete(entityId);
      else next.add(entityId);
      return next;
    });
  }

  async function handleNotifyClick() {
    if (selectedNotifyIds.length === 0) {
      setNotifyError("Select at least one participant to notify.");
      return;
    }
    setSending(true);
    setNotifyError(null);
    try {
      await onNotifyUpdate(selectedNotifyIds, summaryNote.trim());
      if (summaryNote.trim()) {
        setCommitMessage(summaryNote.trim());
      }
      setSummaryNote("");
    } catch (err) {
      setNotifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function handleMarkSelected() {
    const ids = Array.from(selectedReviewIds);
    if (ids.length === 0) return;
    await onMarkReviewed(activeParticipantId, ids);
    setSelectedReviewIds(new Set());
  }

  async function handleMarkAll() {
    const ids = diffs.map((d) => d.entity.id);
    if (ids.length === 0) return;
    await onMarkReviewed(activeParticipantId, ids);
    setSelectedReviewIds(new Set());
  }

  async function handleCommitClick() {
    const msg = commitMessage.trim() || lastSummaryNote || "Update story files";
    setCommitting(true);
    setCommitStatus(null);
    try {
      const res = await onCommit(msg);
      setCommitStatus(res);
      if (res.ok) setCommitMessage("");
    } finally {
      setCommitting(false);
    }
  }

  const hasChangesToNotify =
    allPendingEdits.length > 0 || allPendingMoves.length > 0 || allPendingNotes.length > 0;

  return (
    <div className="changes-view">
      <div className="changes-toolbar">
        <label className="participant-selector">
          <span>Viewing unreviewed for:</span>
          <select
            className="field-input field-input-xs"
            value={activeParticipantId}
            onChange={(e) => {
              onChangeActiveParticipant(e.target.value);
              setSelectedReviewIds(new Set());
            }}
          >
            {participants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.id})
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-xs" onClick={onOpenParticipants}>
          Configure Participants
        </button>
        {unsavedPending.items.length > 0 && (
          <button type="button" className="btn btn-xs" onClick={onDiscardUnsaved}>
            Discard unsaved ({unsavedPending.items.length})
          </button>
        )}
      </div>

      <div className="changes-grid">
        <section className="changes-column">
          <div className="section-header-row">
            <h3>
              Unreviewed for {activeParticipant?.name ?? activeParticipantId} ({diffs.length})
            </h3>
            <div className="section-actions">
              <button
                type="button"
                className="btn btn-xs"
                disabled={!canWriteRepo || selectedReviewIds.size === 0}
                onClick={handleMarkSelected}
              >
                Mark selected ({selectedReviewIds.size})
              </button>
              <button
                type="button"
                className="btn btn-xs"
                disabled={!canWriteRepo || diffs.length === 0}
                onClick={handleMarkAll}
              >
                Mark all reviewed
              </button>
            </div>
          </div>

          {loadingDiffs && <div className="changes-empty">Computing diffs from history…</div>}

          {!loadingDiffs && diffs.length === 0 && (
            <div className="changes-empty">
              All entities are reviewed for {activeParticipant?.name ?? activeParticipantId}.
            </div>
          )}

          <div className="diff-card-list">
            {diffs.map((diff) => (
              <div key={diff.entity.id} className="diff-card">
                <div className="diff-card-header">
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={selectedReviewIds.has(diff.entity.id)}
                      onChange={() => toggleReviewSelect(diff.entity.id)}
                    />
                    <button
                      type="button"
                      className="id-chip"
                      onClick={() => onSelectEntityId(diff.entity.id)}
                    >
                      {diff.entity.id}
                    </button>
                  </label>
                  <span className="diff-entity-title">{diff.entity.title}</span>
                  <span className="badge badge-rev">
                    rev {diff.cursorRevision} → {diff.entity.revision}
                  </span>
                  <span className="badge badge-source" title="Diff baseline source">
                    {diff.baselineSource}
                  </span>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={!canWriteRepo}
                    onClick={() => onMarkReviewed(activeParticipantId, [diff.entity.id])}
                  >
                    Mark reviewed
                  </button>
                </div>

                {diff.fieldDeltas.length > 0 && (
                  <FieldDeltaGroup count={diff.fieldDeltas.length}>
                  <div className="field-delta-list">
                    {diff.fieldDeltas.map((delta) => (
                      <div key={delta.fieldPath} className="field-delta-row">
                        <code className="change-field">{delta.fieldPath}:</code>{" "}
                        <span className="change-before">{formatVal(delta.before)}</span>{" "}
                        <span className="change-arrow">→</span>{" "}
                        <span className="change-after">{formatVal(delta.after)}</span>
                      </div>
                    ))}
                  </div>
                  </FieldDeltaGroup>
                )}

                {diff.bodyChanged && (
                  <div className="prose-diff-block">
                    <div className="prose-diff-title">
                      <code>body</code> (prose diff)
                    </div>
                    <pre className="prose-diff-pre">
                      {diff.bodyDiffLines.map((line, idx) => (
                        <div key={idx} className={`diff-line diff-line-${line.kind}`}>
                          {line.kind === "add" ? "+ " : line.kind === "remove" ? "- " : "  "}
                          {line.text}
                        </div>
                      ))}
                    </pre>
                  </div>
                )}

                {diff.fieldDeltas.length === 0 && !diff.bodyChanged && (
                  <div className="changes-empty-inline">
                    Revision bumped with no field or prose delta vs. baseline.
                  </div>
                )}
              </div>
            ))}
          </div>

          {allPendingEdits.length > 0 && (
            <div className="pending-moves-box">
              <h4>Pending Edits for Next Notify ({allPendingEdits.length})</h4>
              {allPendingEdits.map((edit, idx) => (
                <div key={`${edit.entity_id}-${edit.field_path}-${idx}`} className="change-row">
                  <button
                    type="button"
                    className="id-chip"
                    onClick={() => onSelectEntityId(edit.entity_id)}
                  >
                    {edit.entity_id}
                  </button>
                  <code className="change-field">{edit.field_path}:</code>
                  <span className="change-detail">
                    {formatVal(edit.before)} → {formatVal(edit.after)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {(allPendingMoves.length > 0 || allReviewFlags.length > 0) && (
            <div className="pending-moves-box">
              <h4>Pending Moves &amp; Continuity Flags ({allPendingMoves.length})</h4>
              {allPendingMoves.map((move, idx) => (
                <div key={idx} className="change-row">
                  <span className="change-kind change-kind-move">move</span>
                  <button
                    type="button"
                    className="id-chip"
                    onClick={() => onSelectEntityId(move.entity_id)}
                  >
                    {move.entity_id}
                  </button>
                  <span className="change-detail">
                    {move.from_parent}[{move.from_index}] → {move.to_parent}[{move.to_index}]
                  </span>
                </div>
              ))}
              {allReviewFlags.length > 0 && (
                <div className="changes-flags">
                  <span className="changes-flags-label">Continuity review flags:</span>
                  {allReviewFlags.map((flag) => (
                    <span key={flag} className="flag-chip">
                      {flag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {allPendingNotes.length > 0 && (
            <div className="pending-moves-box">
              <h4>Pending Note Activity ({allPendingNotes.length})</h4>
              {allPendingNotes.map((item, idx) => (
                <div key={idx} className="change-row">
                  <span className="badge badge-note">note</span>
                  <code className="change-field">{item.field_path}</code>
                  <span className="change-detail">
                    {item.note ?? "updated"} by {item.author}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="changes-sidebar">
          <details
            className="panel-card changes-collapsible"
            open={notifyOpen}
            onToggle={(e) => setNotifyOpen(e.currentTarget.open)}
          >
            <summary className="changes-collapsible-summary">
              <h3>Notify Update</h3>
            </summary>
            {!isDesktop && (
              <div className="warn-banner">
                Browser mode: cross-origin webhooks may be blocked by CORS unless the receiver sets
                Access-Control-Allow-Origin headers. Use the desktop app to bypass CORS.
              </div>
            )}
            {hasUnsavedEdits && (
              <div className="warn-banner">
                You have unsaved edits. Save first so notified agents see matching files on disk.
              </div>
            )}
            {notifyError && <div className="error-banner">{notifyError}</div>}

            <div className="notify-targets">
              <span className="muted-label">Participants to notify:</span>
              {participants.map((p) => (
                <label key={p.id} className="checkbox-inline notify-target-row">
                  <input
                    type="checkbox"
                    checked={selectedNotifyIds.includes(p.id)}
                    onChange={() => toggleNotify(p.id)}
                  />
                  <span>{p.name}</span>
                  <span className="muted-label">
                    {p.webhookUrl.trim() ? "" : "(no URL)"}
                  </span>
                </label>
              ))}
            </div>

            <label className="participant-field">
              <span>Summary note</span>
              <textarea
                className="field-input"
                rows={3}
                placeholder="Describe what changed for the reviewing agent(s)…"
                value={summaryNote}
                onChange={(e) => setSummaryNote(e.target.value)}
              />
            </label>

            <button
              type="button"
              className="btn btn-primary"
              disabled={sending || !hasChangesToNotify || selectedNotifyIds.length === 0}
              onClick={handleNotifyClick}
            >
              {sending ? "Sending…" : "Notify update"}
            </button>

            {lastDeliveries.length > 0 && (
              <div className="delivery-results">
                <div className="muted-label">Latest delivery results:</div>
                {lastDeliveries.map((res, idx) => (
                  <div key={`${res.participantId}-${idx}`} className={`delivery-row delivery-${res.status}`}>
                    <strong>{res.participantName}</strong>
                    <span>
                      {res.status === "sent"
                        ? `Sent (HTTP ${res.httpStatus ?? 200})`
                        : res.status === "skipped"
                          ? "Skipped (no URL)"
                          : `Failed: ${res.error ?? "unknown error"}`}
                    </span>
                    {res.status === "failed" && res.sentHeaders && (
                      <span className="muted-label">
                        {" "}
                        [{res.sentHeaders.join(", ")}
                        {res.bodyBytes !== undefined ? ` · ${res.bodyBytes} B` : ""}]
                      </span>
                    )}
                    {res.corsWarning && (
                      <span className="cors-hint"> (possibly blocked by browser CORS)</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </details>

          {isDesktop && (
            <div className="panel-card">
              <h3>Git Commit (Local Only)</h3>
              <p className="modal-note">
                Stages changed story files, <code>.notes/</code>, and <code>.story-editor/</code>. Never pushes
                automatically.
              </p>
              {!isGitRepo && (
                <div className="warn-banner">This folder is not a git repository.</div>
              )}
              <label className="participant-field">
                <span>Commit message</span>
                <input
                  type="text"
                  className="field-input"
                  placeholder={lastSummaryNote || "Update story files"}
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn btn-primary"
                disabled={committing || !isGitRepo}
                onClick={handleCommitClick}
              >
                {committing ? "Committing…" : "Commit"}
              </button>
              {commitStatus && (
                <div className={commitStatus.ok ? "status-inline-ok" : "error-banner"}>
                  {commitStatus.output}
                </div>
              )}
            </div>
          )}

          <details
            className="panel-card changes-collapsible"
            open={logOpen}
            onToggle={(e) => setLogOpen(e.currentTarget.open)}
          >
            <summary className="changes-collapsible-summary">
              <h3>Change-Set Log ({changeSetLog.length})</h3>
            </summary>
            {changeSetLog.length === 0 ? (
              <div className="changes-empty-inline">No sent change-sets logged yet.</div>
            ) : (
              <div className="changeset-log-list">
                {changeSetLog.map((entry) => {
                  const targets =
                    entry.payload.notify && entry.payload.notify.length > 0
                      ? entry.payload.notify
                      : ["fable"];
                  const deliveryByParticipant = new Map(
                    (entry.deliveries ?? []).map((d) => [d.participantId, d]),
                  );
                  const undeliveredIds = getUndeliveredParticipantIds(entry);
                  const allDelivered = undeliveredIds.length === 0;
                  const knownParticipantIds = new Set(participants.map((p) => p.id));
                  const resendTargets = undeliveredIds.filter((id) => knownParticipantIds.has(id));
                  const effectiveResendIds =
                    resendTargets.length > 0 ? resendTargets : selectedNotifyIds;

                  return (
                    <div key={entry.payload.id} className="changeset-log-row">
                      <div>
                        <strong>{entry.payload.id}</strong>
                        <div className="muted-label">
                          {entry.payload.changes.length} change(s) · notify: {targets.join(", ")}
                        </div>
                        <div className="changeset-delivery-badges">
                          {targets.map((targetId) => {
                            const delivery = deliveryByParticipant.get(targetId);
                            if (delivery?.status === "sent") {
                              return (
                                <span
                                  key={targetId}
                                  className="changeset-delivery-badge changeset-delivery-sent"
                                >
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
                            if (delivery?.status === "skipped") {
                              return (
                                <span
                                  key={targetId}
                                  className="changeset-delivery-badge changeset-delivery-pending"
                                >
                                  {targetId}: Skipped
                                </span>
                              );
                            }
                            return (
                              <span
                                key={targetId}
                                className="changeset-delivery-badge changeset-delivery-pending"
                              >
                                {targetId}: Pending
                              </span>
                            );
                          })}
                        </div>
                        {entry.payload.summary_note && (
                          <div className="changeset-log-note">{entry.payload.summary_note}</div>
                        )}
                      </div>
                      {allDelivered ? (
                        <span className="changeset-delivered-badge">Delivered</span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={
                            resendingId === entry.payload.id || effectiveResendIds.length === 0
                          }
                          onClick={async () => {
                            setResendingId(entry.payload.id);
                            try {
                              await onResendChangeSet(entry, effectiveResendIds);
                            } finally {
                              setResendingId(null);
                            }
                          }}
                        >
                          {resendingId === entry.payload.id ? "Sending…" : "Resend"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </details>
        </aside>
      </div>
    </div>
  );
}

/** Shows every field inline, or folds them under a disclosure when an entity changed more than 4 fields. */
function FieldDeltaGroup({ count, children }: { count: number; children: ReactNode }) {
  if (count <= 4) return <>{children}</>;
  return (
    <details className="field-delta-disclosure">
      <summary>{count} fields changed</summary>
      {children}
    </details>
  );
}
