import { useEffect, useState, type ReactNode } from "react";
import "./changesPanel.css";
import { NOTHING_TO_SEND } from "@storyboard-editor/changes";
import { ChangeSetLogList, isUndelivered } from "./ChangeSetLogList.js";
import {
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
  gitUnavailableReason: string;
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
  onNotifyUpdate: (notifyIds: string[], summaryNote: string) => Promise<void>;
  onResendChangeSet: (entry: ChangeSetLogEntry, notifyIds: string[]) => Promise<void>;
  onClearPending: () => Promise<void>;
  onDeleteChangeSet: (entry: ChangeSetLogEntry) => Promise<void>;
  onOpenChangeSetLog: () => void;
  onCommit: (message: string) => Promise<{ ok: boolean; output: string }>;
  onOpenParticipants: () => void;
  onOpenReview: () => void;
}

function formatVal(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return `"${value}"`;
  return JSON.stringify(value);
}

/** One pending change as a full-width button: id tag and field on top, the change text below. */
function PendingChangeButton({
  tag,
  title,
  detail,
  onClick,
}: {
  tag?: string;
  title: ReactNode;
  detail: string;
  onClick?: () => void;
}) {
  return (
    <button type="button" className="pending-change-button" onClick={onClick} disabled={!onClick}>
      <span className="pending-change-title">
        {tag && <span className="change-kind change-kind-move">{tag}</span>}
        {title}
      </span>
      <span className="pending-change-detail" title={detail}>
        {detail}
      </span>
    </button>
  );
}

export function ChangesPanel({
  participants,
  gitUnavailableReason,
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
  onNotifyUpdate,
  onResendChangeSet,
  onClearPending,
  onDeleteChangeSet,
  onOpenChangeSetLog,
  onCommit,
  onOpenParticipants,
  onOpenReview,
}: ChangesPanelProps) {
  const [selectedNotifyIds, setSelectedNotifyIds] = useState<string[]>(() => {
    const enabled = participants.filter((p) => p.enabled).map((p) => p.id);
    return enabled.length > 0 ? enabled : ["fable"];
  });
  const [summaryNote, setSummaryNote] = useState("");
  const [sending, setSending] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [committing, setCommitting] = useState(false);
  const [commitStatus, setCommitStatus] = useState<{ ok: boolean; output: string } | null>(null);
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [notifyOpen, setNotifyOpen] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [gitOpen, setGitOpen] = useState(isGitRepo);

  useEffect(() => {
    setGitOpen(isGitRepo);
  }, [isGitRepo]);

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

  const pendingCount =
    allPendingEdits.length + allPendingMoves.length + allPendingNotes.length + allReviewFlags.length;
  const undeliveredLog = changeSetLog.filter(isUndelivered);

  const hasChangesToNotify =
    allPendingEdits.length > 0 || allPendingMoves.length > 0 || allPendingNotes.length > 0;

  return (
    <div className="changes-view">
      <div className="changes-toolbar">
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
          <div className="review-summary">
            <span>
              Changes by others to review ({diffs.length})
              {loadingDiffs ? " …" : ""}
            </span>
            <button type="button" className="btn btn-xs" onClick={onOpenReview}>
              Open review
            </button>
          </div>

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

            <button
              type="button"
              className="btn btn-primary"
              disabled={sending || !hasChangesToNotify || selectedNotifyIds.length === 0}
              onClick={handleNotifyClick}
            >
              {sending ? "Sending…" : "Notify update"}
            </button>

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

            {pendingCount > 0 && (
              <div className="pending-moves-box pending-next-notify">
                <div className="pending-next-notify-title">Changes included in next notify ({pendingCount})</div>
            {allPendingEdits.length > 0 && (
              <div className="pending-subsection">
                <h4>Edits ({allPendingEdits.length})</h4>
                {allPendingEdits.map((edit, idx) => (
                  <PendingChangeButton
                    key={`${edit.entity_id}-${edit.field_path}-${idx}`}
                    title={
                      <>
                        <span className="id-chip">{edit.entity_id}</span>
                        {edit.field_path !== "created" && <code className="change-field">{edit.field_path}</code>}
                      </>
                    }
                    detail={
                      edit.field_path === "created"
                        ? `created “${String(edit.after)}”`
                        : `${formatVal(edit.before)} → ${formatVal(edit.after)}`
                    }
                    onClick={() => onSelectEntityId(edit.entity_id)}
                  />
                ))}
              </div>
            )}

            {(allPendingMoves.length > 0 || allReviewFlags.length > 0) && (
              <div className="pending-subsection">
                <h4>Pending Moves &amp; Continuity Flags ({allPendingMoves.length})</h4>
                {allPendingMoves.map((move, idx) => (
                  <PendingChangeButton
                    key={idx}
                    tag="move"
                    title={<span className="id-chip">{move.entity_id}</span>}
                    detail={`${move.from_parent}[${move.from_index}] → ${move.to_parent}[${move.to_index}]`}
                    onClick={() => onSelectEntityId(move.entity_id)}
                  />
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
              <div className="pending-subsection">
                <h4>Pending Note Activity ({allPendingNotes.length})</h4>
                {allPendingNotes.map((item, idx) => (
                  <PendingChangeButton
                    key={idx}
                    title={
                      <>
                        <span className="badge badge-note">note</span>
                        <code className="change-field">{item.field_path}</code>
                      </>
                    }
                    detail={`${item.note ?? "updated"} by ${item.author}`}
                    onClick={
                      item.entity_id.startsWith("note:") ? undefined : () => onSelectEntityId(item.entity_id)
                    }
                  />
                ))}
              </div>
            )}
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={!canWriteRepo || clearing}
                  onClick={async () => {
                    if (!window.confirm(`Clear ${pendingCount} pending change(s) without notifying anyone?`)) return;
                    setClearing(true);
                    try {
                      await onClearPending();
                    } finally {
                      setClearing(false);
                    }
                  }}
                >
                  {clearing ? "Clearing…" : "Clear"}
                </button>
              </div>
            )}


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
                          ? res.error === NOTHING_TO_SEND
                            ? "Skipped (nothing new from others)"
                            : "Skipped (no URL)"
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
            <details className="panel-card changes-collapsible" open={gitOpen} onToggle={(e) => setGitOpen(e.currentTarget.open)}>
              <summary className="changes-collapsible-summary">
                <h3>Git Commit (Local Only)</h3>
              </summary>
              <p className="modal-note">
                Stages changed story files, <code>.notes/</code>, and <code>.story-editor/</code>. Never pushes
                automatically.
              </p>
              {!isGitRepo && (
                <div className="warn-banner git-unavailable-reason">
                  Git unavailable{gitUnavailableReason ? `: ${gitUnavailableReason}` : ""}
                </div>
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
            </details>
          )}

          <details className="panel-card changes-collapsible">
            <summary className="changes-collapsible-summary">
              <h3>Undelivered Change-Sets ({undeliveredLog.length})</h3>
            </summary>
            <ChangeSetLogList
              entries={undeliveredLog}
              participants={participants}
              fallbackNotifyIds={selectedNotifyIds}
              canDelete={canWriteRepo}
              emptyText="All change-sets were delivered."
              onResendChangeSet={onResendChangeSet}
              onDeleteChangeSet={onDeleteChangeSet}
            />
            <button type="button" className="btn btn-xs changeset-history-button" onClick={onOpenChangeSetLog}>
              Open change-set history ({changeSetLog.length})
            </button>
          </details>
        </aside>
      </div>
    </div>
  );
}
