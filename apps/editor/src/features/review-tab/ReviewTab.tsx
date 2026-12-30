import { useEffect, useMemo, useRef, useState } from "react";
import type { EntityDiffSummary, ParticipantConfig } from "@storyboard-editor/changes";
import {
  buildReviewGroups,
  flattenReviewItems,
  nextItemAfterEntity,
  resolveSelectedIndex,
  reviewActionForKey,
  stepReviewIndex,
} from "./reviewModel.js";
import { buildSideBySideRows, buildUnifiedLines, type WordSegment } from "./wordDiff.js";
import "./reviewTab.css";

export interface ReviewTabProps {
  participants: ParticipantConfig[];
  activeParticipantId: string;
  onChangeActiveParticipant: (id: string) => void;
  diffs: EntityDiffSummary[];
  loadingDiffs: boolean;
  canWriteRepo: boolean;
  onSelectEntityId: (entityId: string) => void;
  onMarkReviewed: (participantId: string, entityIds: string[]) => Promise<void>;
}

function formatVal(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function Segments({ segments }: { segments: WordSegment[] }) {
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === "same" ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <mark key={index} className={`review-word review-word-${segment.kind}`}>
            {segment.text}
          </mark>
        ),
      )}
    </>
  );
}

function reviewKeyOf(entity: EntityDiffSummary["entity"]): string {
  return entity.reviewKey ?? entity.id;
}

export function ReviewTab({
  participants,
  activeParticipantId,
  onChangeActiveParticipant,
  diffs,
  loadingDiffs,
  canWriteRepo,
  onSelectEntityId,
  onMarkReviewed,
}: ReviewTabProps) {
  const groups = useMemo(() => buildReviewGroups(diffs), [diffs]);
  const items = useMemo(() => flattenReviewItems(groups), [groups]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [checkedEntityIds, setCheckedEntityIds] = useState<Set<string>>(new Set());
  const [proseView, setProseView] = useState<"split" | "unified">("split");
  const fallbackIndexRef = useRef(0);
  const selectedRowRef = useRef<HTMLDivElement | null>(null);

  const selectedIndex = resolveSelectedIndex(items, selectedKey, fallbackIndexRef.current);
  const selectedItem = items[selectedIndex] ?? null;
  const selectedGroup = selectedItem ? groups.find((group) => (group.diff.entity.reviewKey ?? group.diff.entity.id) === selectedItem.reviewKey) : undefined;
  fallbackIndexRef.current = selectedIndex;

  const participantName =
    participants.find((participant) => participant.id === activeParticipantId)?.name ?? activeParticipantId;

  useEffect(() => {
    selectedRowRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedItem?.key]);

  async function markEntities(entityIds: string[]) {
    if (!canWriteRepo || entityIds.length === 0) return;
    await onMarkReviewed(activeParticipantId, entityIds);
    setCheckedEntityIds((prev) => {
      const next = new Set(prev);
      for (const id of entityIds) next.delete(id);
      return next;
    });
  }

  async function markCurrentAndAdvance() {
    if (!selectedItem || !canWriteRepo) return;
    const nextKey = nextItemAfterEntity(items, selectedIndex, selectedItem.reviewKey);
    setSelectedKey(nextKey);
    fallbackIndexRef.current = Math.max(0, selectedIndex);
    await markEntities([selectedItem.reviewKey]);
  }

  // Latest handlers for the window listener, which is registered once.
  const keyStateRef = useRef({ items, selectedIndex, markCurrentAndAdvance });
  keyStateRef.current = { items, selectedIndex, markCurrentAndAdvance };

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const state = keyStateRef.current;
      const action = reviewActionForKey(event, event.target as HTMLElement | null);
      if (!action || state.items.length === 0) return;
      event.preventDefault();
      if (action === "mark") {
        void state.markCurrentAndAdvance();
        return;
      }
      const nextIndex = stepReviewIndex(state.selectedIndex, state.items.length, action === "next" ? 1 : -1);
      setSelectedKey(state.items[nextIndex].key);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  function toggleChecked(entityId: string) {
    setCheckedEntityIds((prev) => {
      const next = new Set(prev);
      if (next.has(entityId)) next.delete(entityId);
      else next.add(entityId);
      return next;
    });
  }

  const checkedIds = diffs
    .map((diff) => diff.entity.reviewKey ?? diff.entity.id)
    .filter((key) => checkedEntityIds.has(key));

  return (
    <div className="review-tab">
      <div className="review-list">
        <div className="review-list-header">
          <label className="review-participant">
            <span>Unreviewed for</span>
            <select
              className="field-input field-input-xs"
              value={activeParticipantId}
              onChange={(event) => {
                onChangeActiveParticipant(event.target.value);
                setCheckedEntityIds(new Set());
                setSelectedKey(null);
              }}
            >
              {participants.map((participant) => (
                <option key={participant.id} value={participant.id}>
                  {participant.name}
                </option>
              ))}
            </select>
            <span>({diffs.length})</span>
          </label>
          <div className="review-list-actions">
            <button
              type="button"
              className="btn btn-xs"
              disabled={!canWriteRepo || checkedIds.length === 0}
              onClick={() => markEntities(checkedIds)}
            >
              Mark selected ({checkedIds.length})
            </button>
            <button
              type="button"
              className="btn btn-xs"
              disabled={!canWriteRepo || diffs.length === 0}
              onClick={() => markEntities(diffs.map((diff) => diff.entity.reviewKey ?? diff.entity.id))}
            >
              Mark all reviewed
            </button>
          </div>
          <div className="review-hint muted-label">J / K next / previous · R mark reviewed</div>
        </div>

        <div className="review-groups">
          {loadingDiffs && <div className="changes-empty">Computing diffs from history…</div>}
          {!loadingDiffs && diffs.length === 0 && (
            <div className="changes-empty">All entities are reviewed for {participantName}.</div>
          )}
          {groups.map((group) => {
            const entity = group.diff.entity;
            return (
              <div key={group.groupKey} className="review-group">
                <div className="review-group-header">
                  <button type="button" className="id-chip" onClick={() => onSelectEntityId(entity.id)}>
                    {entity.id}
                  </button>
                  <span className="review-group-title" title={entity.title}>
                    {entity.title}
                  </span>
                </div>
                {group.items.map((item) => {
                  const isSelected = item.key === selectedItem?.key;
                  return (
                    <div
                      key={item.key}
                      ref={isSelected ? selectedRowRef : undefined}
                      role="button"
                      tabIndex={0}
                      className={`review-item ${isSelected ? "selected" : ""}`}
                      onClick={() => setSelectedKey(item.key)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") setSelectedKey(item.key);
                      }}
                    >
                        <input
                          type="checkbox"
                          aria-label={`Select ${entity.id}`}
                          checked={checkedEntityIds.has(reviewKeyOf(entity))}
                          onChange={() => toggleChecked(reviewKeyOf(entity))}
                          onClick={(event) => event.stopPropagation()}
                        />
                      <code className="review-item-field">{item.field}</code>
                      <span className="badge badge-rev">
                        rev {group.diff.cursorRevision} → {entity.revision}
                      </span>
                      {group.author && <span className="review-item-author">{group.author}</span>}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <div className="review-detail">
        {selectedItem && selectedGroup ? (
          <>
            <div className="review-detail-header">
              <div className="review-detail-title">
                <button
                  type="button"
                  className="id-chip"
                  onClick={() => onSelectEntityId(selectedGroup.diff.entity.id)}
                >
                  {selectedGroup.diff.entity.id}
                </button>
                <strong>{selectedGroup.diff.entity.title}</strong>
                <code>{selectedItem.field}</code>
                <span className="badge badge-rev">
                  rev {selectedGroup.diff.cursorRevision} → {selectedGroup.diff.entity.revision}
                </span>
                <span className="badge badge-source" title="Diff baseline source">
                  {selectedGroup.diff.baselineSource}
                </span>
              </div>
              <div className="review-detail-actions">
                {selectedItem.kind === "prose" && (
                  <div className="mode-toggle" role="group" aria-label="Prose diff view">
                    <button
                      type="button"
                      className={`btn btn-xs ${proseView === "split" ? "btn-active" : ""}`}
                      onClick={() => setProseView("split")}
                    >
                      Side by side
                    </button>
                    <button
                      type="button"
                      className={`btn btn-xs ${proseView === "unified" ? "btn-active" : ""}`}
                      onClick={() => setProseView("unified")}
                    >
                      Unified
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={!canWriteRepo}
                  onClick={() => markCurrentAndAdvance()}
                >
                  Mark reviewed
                </button>
              </div>
            </div>

            <div className="review-detail-body">
              {selectedItem.kind === "prose" &&
                (proseView === "split" ? (
                  <div className="review-split">
                    <div className="review-split-head">Before</div>
                    <div className="review-split-head">After</div>
                    {buildSideBySideRows(selectedGroup.diff.bodyDiffLines).map((row, index) => (
                      <div key={index} className="review-split-row">
                        <pre className={`review-cell review-cell-${row.leftKind}`}>
                          {row.left && <Segments segments={row.left} />}
                        </pre>
                        <pre className={`review-cell review-cell-${row.rightKind}`}>
                          {row.right && <Segments segments={row.right} />}
                        </pre>
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="review-unified">
                    {buildUnifiedLines(selectedGroup.diff.bodyDiffLines).map((line, index) => (
                      <div key={index} className={`diff-line diff-line-${line.kind}`}>
                        {line.kind === "add" ? "+ " : line.kind === "remove" ? "- " : "  "}
                        <Segments segments={line.segments} />
                      </div>
                    ))}
                  </pre>
                ))}

              {selectedItem.kind === "field" && (
                <table className="review-fields">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Before</th>
                      <th>After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedGroup.diff.fieldDeltas.map((delta, index) => (
                      <tr key={delta.fieldPath} className={index === selectedItem.fieldIndex ? "selected" : ""}>
                        <td>
                          <code>{delta.fieldPath}</code>
                        </td>
                        <td className="change-before">{formatVal(delta.before)}</td>
                        <td className="change-after">{formatVal(delta.after)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {selectedItem.kind === "none" && (
                <div className="changes-empty-inline">
                  Revision bumped with no field or prose delta vs. baseline.
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="changes-empty">Select a change to see its diff.</div>
        )}
      </div>
    </div>
  );
}
