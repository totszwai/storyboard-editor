import { useMemo, useState } from "react";
import { isNoteReadOrResolved } from "@storyboard-editor/notes";
import { NoteEditControls, NoteEditedHistory } from "../notes-panel/NoteEditControls.js";
import { NoteReplyInput } from "../notes-panel/NoteReplyInput.js";
import {
  CollapsedNoteLine,
  NoteReadButton,
  shouldCollapseNote,

  type NoteReadProps,
} from "../notes-panel/NoteReadControls.js";
import type { NoteEntity, StoryIndex } from "@storyboard-editor/repo";
import { SuggestionCard } from "../prose-pane/SuggestionCard.js";
import {
  evaluateSuggestion,
  NOTE_KINDS,
  type NoteAnchorResolution,
  type NoteStatus,
} from "@storyboard-editor/notes";

export interface NotesInboxProps {
  index: StoryIndex;
  resolutions: Map<string, NoteAnchorResolution>;
  latestChangeSetId?: string;
  onNavigateEntity: (entityId: string, noteId?: string) => void;
  author: string;
  onReplyNote: (note: NoteEntity, body: string) => void;
  onEditNote: (note: NoteEntity, body: string) => void;
  onSetNoteStatus: (note: NoteEntity, status: NoteStatus, resolvedByChangeSet?: string) => void;
  onUpdateAnchorPath: (note: NoteEntity, anchorIndex: number, nextFieldPath: string) => void;
  onAcceptSuggestion?: (note: NoteEntity) => void;
  onRejectSuggestion?: (note: NoteEntity, reply?: string) => void;
  read: NoteReadProps;
  onMarkNotesRead: (notes: NoteEntity[]) => void;
}

function formatShortTime(iso: string): string {
  if (!iso) return "";
  return iso.replace("T", " ").slice(0, 16);
}

export function NotesInbox({
  index,
  resolutions,
  latestChangeSetId,
  onNavigateEntity,
  author,
  onReplyNote,
  onEditNote,
  onSetNoteStatus,
  onUpdateAnchorPath,
  onAcceptSuggestion,
  onRejectSuggestion,
  read,
  onMarkNotesRead,
}: NotesInboxProps) {
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("open");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [authorFilter, setAuthorFilter] = useState<string>("all");
  const [entityFilter, setEntityFilter] = useState<string>("all");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [linkChangeSet, setLinkChangeSet] = useState(Boolean(latestChangeSetId));

  const authors = useMemo(() => {
    const set = new Set<string>();
    for (const note of index.notes) {
      if (note.author) set.add(note.author);
    }
    return Array.from(set).sort();
  }, [index.notes]);

  const anchoredEntities = useMemo(() => {
    const map = new Map<string, string>();
    for (const note of index.notes) {
      for (const anchor of note.anchors) {
        if (!map.has(anchor.entity_id)) {
          const ent = index.entitiesById.get(anchor.entity_id);
          map.set(anchor.entity_id, ent ? `${ent.title} (${anchor.entity_id})` : anchor.entity_id);
        }
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [index.notes, index.entitiesById]);

  const openSuggestionsByPassage = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const note of index.notes) {
      if (note.kind !== "suggestion" || note.status !== "open") continue;
      const entityId = note.anchors[0]?.entity_id ?? "unknown";
      const entity = index.entitiesById.get(entityId);
      const entry = counts.get(entityId) ?? { label: entity ? entity.title : entityId, count: 0 };
      entry.count += 1;
      counts.set(entityId, entry);
    }
    return Array.from(counts.entries()).sort((a, b) => a[1].label.localeCompare(b[1].label));
  }, [index.notes, index.entitiesById]);
  const openSuggestionCount = openSuggestionsByPassage.reduce((sum, [, entry]) => sum + entry.count, 0);

  const filteredNotes = useMemo(() => {
    return index.notes
      .filter((note) => {
        const res = resolutions.get(note.id);
        if (showSuggestions && note.kind !== "suggestion") return false;
        if (statusFilter === "orphaned") {
          if (!res?.isOrphaned) return false;
        } else if (statusFilter !== "all" && note.status !== statusFilter) {
          return false;
        }
        if (kindFilter !== "all" && note.kind !== kindFilter) return false;
        if (authorFilter !== "all" && note.author !== authorFilter) return false;
        if (entityFilter !== "all" && !note.anchors.some((a) => a.entity_id === entityFilter)) {
          return false;
        }
        if (unreadOnly && isNoteReadOrResolved(note, read.reader)) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [index.notes, resolutions, statusFilter, kindFilter, authorFilter, entityFilter, showSuggestions, unreadOnly, read.reader]);

  function handleSubmitReply(note: NoteEntity) {
    const text = (replyDrafts[note.id] ?? "").trim();
    if (!text) return;
    onReplyNote(note, text);
    setReplyDrafts((prev) => ({ ...prev, [note.id]: "" }));
  }

  return (
    <div className="notes-inbox">
      <div className="notes-inbox-toolbar">
        <label className="participant-selector">
          <span>Status:</span>
          <select
            className="field-input field-input-xs"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All ({index.notes.length})</option>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
            <option value="wontfix">Won&apos;t fix</option>
            <option value="orphaned">Orphaned</option>
          </select>
        </label>

        <label className="participant-selector">
          <span>Kind:</span>
          <select
            className="field-input field-input-xs"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
          >
            <option value="all">All kinds</option>
            {NOTE_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>

        <label className="participant-selector">
          <span>Author:</span>
          <select
            className="field-input field-input-xs"
            value={authorFilter}
            onChange={(e) => setAuthorFilter(e.target.value)}
          >
            <option value="all">All authors</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>

        <label className="participant-selector">
          <span>Entity:</span>
          <select
            className="field-input field-input-xs"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
          >
            <option value="all">All entities</option>
            {anchoredEntities.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={"btn btn-xs" + (unreadOnly ? " btn-active" : "")}
          aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly((prev) => !prev)}
        >
          Unread ({index.notes.filter((note) => !isNoteReadOrResolved(note, read.reader)).length})
        </button>
        <button
          type="button"
          className="btn btn-xs"
          disabled={!filteredNotes.some((note) => !isNoteReadOrResolved(note, read.reader))}
          onClick={() => onMarkNotesRead(filteredNotes.filter((note) => !isNoteReadOrResolved(note, read.reader)))}
        >
          Mark all read
        </button>

        {latestChangeSetId && (
          <label className="note-cs-toggle" style={{ marginLeft: "auto" }}>
            <input
              type="checkbox"
              checked={linkChangeSet}
              onChange={(e) => setLinkChangeSet(e.target.checked)}
            />
            <span>Link {latestChangeSetId} on resolve</span>
          </label>
        )}
      </div>

      <div className="notes-suggestions-filter">
        <button
          type="button"
          className={"btn btn-xs" + (showSuggestions ? " btn-active" : "")}
          aria-pressed={showSuggestions}
          onClick={() => setShowSuggestions((prev) => !prev)}
        >
          Suggestions ({openSuggestionCount} open)
        </button>
        {showSuggestions &&
          openSuggestionsByPassage.map(([entityId, entry]) => (
            <button
              key={entityId}
              type="button"
              className="chip"
              onClick={() => onNavigateEntity(entityId)}
              title={entityId}
            >
              {entry.label}: {entry.count}
            </button>
          ))}
      </div>

      <div className="notes-inbox-list">
        {filteredNotes.length === 0 ? (
          <div className="empty-state">No notes match the current filters.</div>
        ) : (
          filteredNotes.map((note) => {
            const resolution = resolutions.get(note.id);
            const isOrphaned = resolution?.isOrphaned ?? false;
            if (shouldCollapseNote(note, read.reader, read.expandedIds.has(note.id))) {
              return (
                <div key={note.id} className="note-card note-card-collapsed">
                  <CollapsedNoteLine note={note} onSetExpanded={read.onSetExpanded} />
                </div>
              );
            }

            return (
              <div
                key={note.id}
                className={`note-card ${isOrphaned ? "note-card-orphaned" : ""}`}
              >
                <div className="note-card-header">
                  <span className={`badge ${note.status === "open" ? "badge-note" : "badge-ok"}`}>
                    {note.status}
                  </span>
                  <span className="badge">{note.kind}</span>
                  {isOrphaned && <span className="badge badge-err">orphaned</span>}
                  <span className="entity-path">{note.id}</span>
                  <span className="note-meta">
                    {note.author} · {formatShortTime(note.created_at)}
                  </span>
                </div>

                <div className="note-inbox-anchors">
                  {(resolution?.anchors ?? note.anchors.map((anchor, anchorIndex) => ({
                    anchorIndex,
                    anchor,
                    status: "anchored" as const,
                    updatedFieldPath: undefined as string | undefined,
                    reason: undefined as string | undefined,
                  }))).map((resolved) => {
                    const target = index.entitiesById.get(resolved.anchor.entity_id);
                    return (
                      <div key={resolved.anchorIndex} className="note-anchor-row">
                        <button
                          type="button"
                          className={`chip ${target ? "" : "chip-broken"}`}
                          onClick={() => onNavigateEntity(resolved.anchor.entity_id, note.id)}
                        >
                          {target ? `${target.title} (${resolved.anchor.entity_id})` : resolved.anchor.entity_id}
                        </button>
                        {resolved.anchor.field_path && (
                          <span className="entity-path">@{resolved.anchor.field_path}</span>
                        )}
                        {resolved.anchor.quote && (
                          <span className="note-quote-inline">
                            &ldquo;{resolved.anchor.quote}&rdquo;
                          </span>
                        )}
                        {resolved.status === "reanchored" && resolved.updatedFieldPath && (
                          <button
                            type="button"
                            className="btn btn-xs"
                            onClick={() =>
                              onUpdateAnchorPath(note, resolved.anchorIndex, resolved.updatedFieldPath!)
                            }
                          >
                            Update to @{resolved.updatedFieldPath}
                          </button>
                        )}
                        {resolved.status === "orphaned" && resolved.reason && (
                          <span className="note-orphan-reason">{resolved.reason}</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {note.kind === "suggestion" ? (
                  (() => {
                    const state = evaluateSuggestion(note, index);
                    const isStale = note.status === "open" && state.match.status === "stale";
                    return (
                      <SuggestionCard
                        note={note}
                        quote={note.anchors.find((a) => a.quote)?.quote ?? ""}
                        isStale={isStale}
                        staleReason={state.match.status === "stale" ? state.match.reason : undefined}
                        onAccept={(n) => onAcceptSuggestion?.(n)}
                        onReject={(n, reply) => onRejectSuggestion?.(n, reply)}
                      />
                    );
                  })()
                ) : (
                  <div className="note-body">{note.body.trim()}</div>
                )}
                <NoteEditedHistory note={note} />
                <NoteEditControls note={note} author={author} onEditNote={onEditNote} />
                {note.kind === "suggestion" && typeof note.data.resolution === "string" && (
                  <div className="entity-path" style={{ marginTop: 4 }}>
                    {note.data.resolution}
                    {typeof note.data.resolved_by === "string" ? " by " + note.data.resolved_by : ""}
                  </div>
                )}

                {note.resolved_by_change_set && (
                  <div className="entity-path" style={{ marginTop: 4 }}>
                    Resolved by {note.resolved_by_change_set}
                  </div>
                )}

                {note.replies.length > 0 && (
                  <div className="note-replies">
                    {note.replies.map((reply, idx) => (
                      <div key={idx} className="note-reply">
                        <strong>{reply.author}</strong>{" "}
                        <span className="note-meta">{formatShortTime(reply.created_at)}</span>
                        <div>{reply.body}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="note-reply-box">
                  <NoteReplyInput
                    placeholder="Write a reply..."
                    value={replyDrafts[note.id] ?? ""}
                    onChange={(value) => setReplyDrafts((prev) => ({ ...prev, [note.id]: value }))}
                    onSubmit={() => handleSubmitReply(note)}
                  />
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={!(replyDrafts[note.id] ?? "").trim()}
                    onClick={() => handleSubmitReply(note)}
                  >
                    Reply
                  </button>
                  <NoteReadButton note={note} {...read} />
                  {note.status !== "resolved" && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() =>
                        onSetNoteStatus(
                          note,
                          "resolved",
                          linkChangeSet ? latestChangeSetId : undefined,
                        )
                      }
                    >
                      Resolve
                    </button>
                  )}
                  {note.status !== "wontfix" && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => onSetNoteStatus(note, "wontfix")}
                    >
                      Won&apos;t fix
                    </button>
                  )}
                  {note.status !== "open" && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => onSetNoteStatus(note, "open")}
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
