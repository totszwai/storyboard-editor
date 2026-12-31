import { useEffect, useState, type MouseEvent } from "react";
import { NoteReplyInput } from "./NoteReplyInput.js";
import { NoteEditControls, NoteEditedHistory } from "./NoteEditControls.js";
import {
  CollapsedNoteLine,
  NoteReadButton,
  shouldCollapseNote,

  type NoteReadProps,
} from "./NoteReadControls.js";
import { PanelSuggestion } from "./SuggestionPreview.js";
import { parseSceneMetadata } from "../prose-pane/sceneMetadata.js";
import { bodyQuoteAnchor, locateNoteQuote } from "../note-quote/quoteRange.js";
import { noteQuoteCardProps, pinNoteQuote } from "../note-quote/noteQuoteFocus.js";
import { resolveSceneProse, type NoteAnchor, type NoteEntity, type StoryEntity, type StoryIndex } from "@storyboard-editor/repo";
import {
  NOTE_KINDS,
  type NoteAnchorResolution,
  type NoteKind,
  type NoteStatus,
} from "@storyboard-editor/notes";

export interface NoteDraftTarget {
  entityId: string;
  fieldPath?: string;
  quote?: string;
}

export interface NotesPanelProps {
  entity: StoryEntity;
  notes: NoteEntity[];
  resolutions: Map<string, NoteAnchorResolution>;
  author: string;
  latestChangeSetId?: string;
  focusedNoteId?: string | null;
  draftTarget?: NoteDraftTarget | null;
  onClearDraftTarget: () => void;
  onCreateNote: (input: {
    title: string;
    kind: NoteKind;
    body: string;
    anchors: NoteAnchor[];
  }) => void;
  onReplyNote: (note: NoteEntity, body: string) => void;
  onEditNote: (note: NoteEntity, body: string) => void;
  onSetNoteStatus: (note: NoteEntity, status: NoteStatus, resolvedByChangeSet?: string) => void;
  onUpdateAnchorPath: (note: NoteEntity, anchorIndex: number, nextFieldPath: string) => void;
  index: StoryIndex;
  onAcceptSuggestion?: (note: NoteEntity) => void;
  onRejectSuggestion?: (note: NoteEntity, reply?: string) => void;
  read: NoteReadProps;
}

function formatShortTime(iso: string): string {
  if (!iso) return "";
  return iso.replace("T", " ").slice(0, 16);
}

export function NotesPanel({
  entity,
  notes,
  resolutions,
  author,
  latestChangeSetId,
  focusedNoteId,
  draftTarget,
  onClearDraftTarget,
  onCreateNote,
  onReplyNote,
  onEditNote,
  onSetNoteStatus,
  onUpdateAnchorPath,
  index,
  onAcceptSuggestion,
  onRejectSuggestion,
  read,
}: NotesPanelProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<NoteKind>("review");
  const [fieldPath, setFieldPath] = useState("");
  const [quote, setQuote] = useState("");
  const [body, setBody] = useState("");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [linkChangeSet, setLinkChangeSet] = useState(Boolean(latestChangeSetId));

  // Same visible prose the Prose view shows, so quote lookups agree (scene metadata header stripped).
  const resolvedSceneProse = entity.kind === "scene" ? resolveSceneProse(entity, index) : null;
  const quoteProseStart =
    resolvedSceneProse && !resolvedSceneProse.missing
      ? parseSceneMetadata(resolvedSceneProse.prose, entity.data).proseStart
      : 0;
  const quoteProse = resolvedSceneProse ? resolvedSceneProse.prose.slice(quoteProseStart) : entity.body;

  function handleCardClick(event: MouseEvent<HTMLElement>, note: NoteEntity) {
    const target = event.target as HTMLElement;
    const control = target.closest("button, textarea, input, select, a");
    if (control && control !== event.currentTarget) return;
    if (bodyQuoteAnchor(note, entity.id)) pinNoteQuote(note.id);
  }

  useEffect(() => {
    if (draftTarget && draftTarget.entityId === entity.id) {
      setComposerOpen(true);
      setFieldPath(draftTarget.fieldPath ?? "");
      setQuote(draftTarget.quote ?? "");
      setTitle(
        draftTarget.fieldPath === "body"
          ? `${entity.title} prose`
          : draftTarget.fieldPath
            ? `${entity.title} ${draftTarget.fieldPath}`
            : entity.title,
      );
    }
  }, [draftTarget, entity.id, entity.title]);

  useEffect(() => {
    setLinkChangeSet(Boolean(latestChangeSetId));
  }, [latestChangeSetId]);

  function handleOpenNew() {
    setComposerOpen(true);
    setFieldPath("");
    setQuote("");
    setTitle(entity.title);
    setBody("");
  }

  function handleCancelComposer() {
    setComposerOpen(false);
    setTitle("");
    setFieldPath("");
    setQuote("");
    setBody("");
    onClearDraftTarget();
  }

  function handleSubmitNew() {
    const trimmedBody = body.trim();
    if (!trimmedBody) return;
    const anchor: NoteAnchor = {
      entity_id: entity.id,
      ...(fieldPath.trim() ? { field_path: fieldPath.trim() } : {}),
      ...(quote.trim() ? { quote: quote.trim() } : {}),
    };
    onCreateNote({
      title: title.trim() || entity.title || entity.id,
      kind,
      body: trimmedBody,
      anchors: [anchor],
    });
    handleCancelComposer();
  }

  function handleSubmitReply(note: NoteEntity) {
    const text = (replyDrafts[note.id] ?? "").trim();
    if (!text) return;
    onReplyNote(note, text);
    setReplyDrafts((prev) => ({ ...prev, [note.id]: "" }));
  }

  return (
    <div className="tree-group">
      <div className="notes-section-header">
        <span className="tree-group-title" style={{ margin: 0 }}>
          Notes ({notes.length})
        </span>
        <button type="button" className="btn btn-xs" onClick={handleOpenNew}>
          + Add note
        </button>
      </div>

      {composerOpen && (
        <div className="note-composer">
          <div className="note-composer-row">
            <input
              type="text"
              className="field-input field-input-xs"
              placeholder="Short title (for slug)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <select
              className="field-input field-input-xs"
              value={kind}
              onChange={(e) => setKind(e.target.value as NoteKind)}
            >
              {NOTE_KINDS.filter((k) => k !== "suggestion").map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>
          <div className="note-composer-row">
            <input
              type="text"
              className="field-input field-input-xs"
              placeholder="Field path (optional, e.g. summary or body)"
              value={fieldPath}
              onChange={(e) => setFieldPath(e.target.value)}
            />
          </div>
          {quote && (
            <div className="note-quote-preview" title="Quoted text anchor">
              &ldquo;{quote.length > 120 ? `${quote.slice(0, 120)}…` : quote}&rdquo;
              <button
                type="button"
                className="btn btn-xs"
                style={{ marginLeft: 6 }}
                onClick={() => setQuote("")}
              >
                ×
              </button>
            </div>
          )}
          <textarea
            className="field-input field-textarea"
            rows={3}
            placeholder={`Write note as ${author || "eric"}...`}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="note-composer-actions">
            <button
              type="button"
              className="btn btn-primary btn-xs"
              disabled={!body.trim()}
              onClick={handleSubmitNew}
            >
              Add note
            </button>
            <button type="button" className="btn btn-xs" onClick={handleCancelComposer}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {latestChangeSetId && notes.some((n) => n.status === "open") && (
        <label className="note-cs-toggle">
          <input
            type="checkbox"
            checked={linkChangeSet}
            onChange={(e) => setLinkChangeSet(e.target.checked)}
          />
          <span>Link {latestChangeSetId} on resolve</span>
        </label>
      )}

      {notes.length === 0 ? (
        <div style={{ color: "var(--muted)", fontSize: 12 }}>No notes anchored here.</div>
      ) : (
        notes.map((note) => {
          const resolution = resolutions.get(note.id);
          const isOrphaned = resolution?.isOrphaned ?? false;
          const isFocused = focusedNoteId === note.id;
          if (shouldCollapseNote(note, read.reader, read.expandedIds.has(note.id))) {
            return (
              <div key={note.id} className={`note-card note-card-collapsed ${isFocused ? "note-card-focused" : ""}`}>
                <CollapsedNoteLine note={note} onSetExpanded={read.onSetExpanded} />
              </div>
            );
          }

          return (
            <div
              key={note.id}
              {...(bodyQuoteAnchor(note, entity.id) ? noteQuoteCardProps(note.id) : {})}
              onClick={(event) => handleCardClick(event, note)}
              className={`note-card ${isFocused ? "note-card-focused" : ""} ${isOrphaned ? "note-card-orphaned" : ""}`}
            >
              <div className="note-card-header">
                <span className={`badge ${note.status === "open" ? "badge-note" : "badge-ok"}`}>
                  {note.status}
                </span>
                <span className="badge">{note.kind}</span>
                {isOrphaned && <span className="badge badge-err">orphaned</span>}
                <span className="note-meta">
                  {note.author} · {formatShortTime(note.created_at)}
                </span>
              </div>

              {(resolution?.anchors ?? note.anchors.map((anchor, anchorIndex) => ({
                anchorIndex,
                anchor,
                status: "anchored" as const,
                updatedFieldPath: undefined as string | undefined,
                reason: undefined as string | undefined,
              })))
                .filter((resolved) => resolved.anchor.entity_id === entity.id)
                .map((resolved) => (
                  <div key={resolved.anchorIndex} className="note-anchor-row">
                    {resolved.anchor.field_path && (
                      <span className="entity-path">@{resolved.anchor.field_path}</span>
                    )}
                    {resolved.anchor.quote && (
                      <span className="note-quote-inline">&ldquo;{resolved.anchor.quote}&rdquo;</span>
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
                ))}

              {bodyQuoteAnchor(note, entity.id) &&
                !locateNoteQuote(note, entity.id, quoteProse, quoteProseStart) && (
                  <div className="note-quote-missing">quote not found</div>
                )}

              <div className="note-body">{note.body.trim()}</div>
              <NoteEditedHistory note={note} />
              <NoteEditControls note={note} author={author} onEditNote={onEditNote} />

              {note.kind === "suggestion" && note.status === "open" && (
                <PanelSuggestion
                  note={note}
                  index={index}
                  onAccept={onAcceptSuggestion}
                  onReject={onRejectSuggestion}
                />
              )}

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
              </div>

              <div className="note-status-actions">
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
  );
}
