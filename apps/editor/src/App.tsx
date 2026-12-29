import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseEntityId } from "@storyboard-editor/schema";
import {
  applyEntityEdit,
  buildStoryOutline,
  indexStoryFiles,
  moveChapter,
  moveScene,
  reorderBookInSeries,
  resolveSceneProse,
  validateStoryIndex,
  type NoteAnchor,
  type NoteEntity,
  type StoryEntity,
  type StoryIndex,
  type ValidationIssue,
  type VirtualFile,
} from "@storyboard-editor/repo";
import {
  buildChangeSetFromDiffs,
  changeSetLogPath,
  CHANGESETS_DIR_PATH,
  computeEntityDiff,
  createEmptyPendingChanges,
  findUnreviewedEntities,
  isNoteChangeItem,
  markEntitiesReviewed,
  mergePendingMoves,
  nextChangeSetId,
  parsePendingChanges,
  parseReviewsMap,
  PENDING_FILE_PATH,
  recordEntityEdit,
  recordMove,
  recordNoteActivity,
  REVIEWS_FILE_PATH,
  serializePendingChanges,
  serializeReviewsMap,
  validateChangeSet,
  validateReviewsMap,
  type ChangeSetLogEntry,
  type ChangeSetPayload,
  type EntityBaseline,
  type EntityDiffSummary,
  type ParticipantConfig,
  type PendingChangesState,
  type ReviewEntitySnapshot,
  type ReviewsMap,
  type WebhookDeliveryResult,
} from "@storyboard-editor/changes";
import {
  isTauriRuntime,
  loadFolderFromFileList,
  openFolderViaBrowserPicker,
  openFolderViaTauri,
  type FolderHandle,
  type LoadedFolder,
} from "./folderLoader.js";
import { writeFilesToFolder } from "./folderWriter.js";
import { DEFAULT_PARTICIPANTS, loadParticipants, saveParticipants } from "./participantsConfig.js";
import { captureEntitySnapshots, getSnapshotBaseline } from "./snapshots.js";
import {
  commitStoryRepoChanges,
  getEntityBaselineFromGit,
  isGitRepoAvailable,
} from "./gitService.js";
import { sendChangeSetWebhooks } from "./webhookClient.js";
import { OutlineTree } from "./features/outline-tree/OutlineTree.js";
import { EntityForm } from "./features/entity-form/EntityForm.js";
import { RawView } from "./features/raw-view/RawView.js";
import { ProsePane } from "./features/prose-pane/ProsePane.js";
import { ReferencesPanel } from "./features/references-panel/ReferencesPanel.js";
import { ValidationPanel } from "./features/validation-panel/ValidationPanel.js";
import { SceneBoard } from "./features/scene-board/SceneBoard.js";
import { ChangesPanel } from "./features/changes-panel/ChangesPanel.js";
import {
  createNote,
  reanchorNotesForEntityData,
  replyToNote,
  resolveNoteAnchors,
  setNoteStatus,
  updateNoteAnchorPath,
  type NoteAnchorResolution,
  type NoteKind,
  type NoteStatus,
} from "@storyboard-editor/notes";
import { ParticipantsSettings } from "./features/participants-settings/ParticipantsSettings.js";
import { NotesPanel, type NoteDraftTarget } from "./features/notes-panel/NotesPanel.js";
import { NotesInbox } from "./features/notes-inbox/NotesInbox.js";

type DetailTab = "form" | "prose" | "raw";
type ViewMode = "navigator" | "board" | "changes" | "notes";

interface EditorSnapshot {
  files: VirtualFile[];
  dirtyPaths: string[];
  pending: PendingChangesState;
}

function mergeVirtualFiles(base: VirtualFile[], updates: VirtualFile[]): VirtualFile[] {
  const map = new Map(base.map((f) => [f.path, f]));
  for (const u of updates) map.set(u.path, u);
  return Array.from(map.values());
}

function toReviewSnapshots(index: StoryIndex): ReviewEntitySnapshot[] {
  const list: ReviewEntitySnapshot[] = [];
  for (const entity of index.entitiesByKey.values()) {
    if (!entity.id) continue;
    const rev = typeof entity.data.revision === "number" ? entity.data.revision : 1;
    const legacy =
      typeof entity.data.last_reviewed_revision === "number"
        ? entity.data.last_reviewed_revision
        : undefined;

    const effectiveBody =
      entity.kind === "scene" ? resolveSceneProse(entity, index).prose : entity.body;

    list.push({
      id: entity.id,
      path: entity.path,
      title: entity.title,
      kind: entity.kind,
      revision: rev,
      data: entity.data,
      body: effectiveBody,
      ...(legacy !== undefined ? { legacyLastReviewedRevision: legacy } : {}),
    });
  }
  return list;
}

function parseChangeSetLogs(files: VirtualFile[]): ChangeSetLogEntry[] {
  const entries: ChangeSetLogEntry[] = [];
  const prefix = `${CHANGESETS_DIR_PATH}/`;
  for (const file of files) {
    const norm = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!norm.startsWith(prefix) || !norm.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(file.content) as ChangeSetPayload;
      if (parsed && typeof parsed.id === "string" && Array.isArray(parsed.changes)) {
        entries.push({ filePath: norm, payload: parsed });
      }
    } catch {
      // Ignore malformed log files
    }
  }
  return entries.sort((a, b) => b.payload.created_at.localeCompare(a.payload.created_at));
}

export function App() {
  const isDesktop = isTauriRuntime();
  const [repoName, setRepoName] = useState<string>("");
  const [folderHandle, setFolderHandle] = useState<FolderHandle | null>(null);
  const [savedFiles, setSavedFiles] = useState<VirtualFile[]>([]);
  const [files, setFiles] = useState<VirtualFile[] | null>(null);
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingChangesState>(createEmptyPendingChanges);
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);

  const [participants, setParticipants] = useState<ParticipantConfig[]>(DEFAULT_PARTICIPANTS);
  const [activeParticipantId, setActiveParticipantId] = useState<string>("fable");
  const [showParticipantsModal, setShowParticipantsModal] = useState<boolean>(false);
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null);
  const [noteDraftTarget, setNoteDraftTarget] = useState<NoteDraftTarget | null>(null);
  const [isGitRepo, setIsGitRepo] = useState<boolean>(false);
  const [diffs, setDiffs] = useState<EntityDiffSummary[]>([]);
  const [loadingDiffs, setLoadingDiffs] = useState<boolean>(false);
  const [lastDeliveries, setLastDeliveries] = useState<WebhookDeliveryResult[]>([]);
  const [lastSummaryNote, setLastSummaryNote] = useState<string>("");

  const [author, setAuthor] = useState<string>("eric");
  const [viewMode, setViewMode] = useState<ViewMode>("navigator");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>("form");
  const [rawParseError, setRawParseError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void loadParticipants().then((loaded) => {
      setParticipants(loaded);
      if (loaded.length > 0 && !loaded.some((p) => p.id === activeParticipantId)) {
        setActiveParticipantId(loaded[0].id);
      }
    });
  }, []);

  const index: StoryIndex | null = useMemo(
    () => (files ? indexStoryFiles(files) : null),
    [files],
  );
  const outline = useMemo(() => (index ? buildStoryOutline(index) : null), [index]);
  const issues = useMemo(() => (index ? validateStoryIndex(index) : []), [index]);

  const reviewsMap: ReviewsMap = useMemo(
    () => (index?.reviewsFile ? parseReviewsMap(index.reviewsFile.data) : {}),
    [index],
  );

  const entitySnapshots = useMemo(
    () => (index ? toReviewSnapshots(index) : []),
    [index],
  );

  const unreviewed = useMemo(
    () => findUnreviewedEntities(entitySnapshots, reviewsMap, activeParticipantId),
    [entitySnapshots, reviewsMap, activeParticipantId],
  );

  const unreviewedEntityIds = useMemo(
    () => new Set(unreviewed.map((u) => u.entity.id)),
    [unreviewed],
  );

  const persistedPending: PendingChangesState = useMemo(() => {
    if (!files) return createEmptyPendingChanges();
    const pendingFile = files.find(
      (f) => f.path.replace(/\\/g, "/").replace(/^\/+/, "") === PENDING_FILE_PATH,
    );
    return pendingFile ? parsePendingChanges(pendingFile.content) : createEmptyPendingChanges();
  }, [files]);

  const changeSetLog = useMemo(
    () => (files ? parseChangeSetLogs(files) : []),
    [files],
  );
  const latestChangeSetId = changeSetLog[0]?.payload.id;

  const noteResolutions = useMemo(() => {
    const map = new Map<string, NoteAnchorResolution>();
    if (!index) return map;
    for (const note of index.notes) {
      map.set(note.id, resolveNoteAnchors(note, index));
    }
    return map;
  }, [index]);

  const totalOpenNotes = useMemo(
    () => (index ? index.notes.filter((n) => n.status === "open").length : 0),
    [index],
  );

  const hasParseError = useMemo(
    () => Boolean(rawParseError) || issues.some((i) => i.source === "parse"),
    [rawParseError, issues],
  );

  const errorCountByKey = useMemo(() => {
    const counts = new Map<string, number>();
    for (const issue of issues) {
      if (issue.entityKey) {
        counts.set(issue.entityKey, (counts.get(issue.entityKey) ?? 0) + 1);
      }
    }
    return counts;
  }, [issues]);

  const selectedEntity: StoryEntity | null =
    selectedKey && index ? (index.entitiesByKey.get(selectedKey) ?? null) : null;

  const activeParticipant =
    participants.find((p) => p.id === activeParticipantId) ?? participants[0];

  // Recompute field-level & prose diffs whenever unreviewed entities or git status changes
  useEffect(() => {
    let cancelled = false;
    async function computeAll() {
      if (unreviewed.length === 0) {
        setDiffs([]);
        setLoadingDiffs(false);
        return;
      }
      setLoadingDiffs(true);
      const rootPath = folderHandle?.mode === "tauri" ? folderHandle.rootPath : "";

      const computed = await Promise.all(
        unreviewed.map(async ({ entity, cursorRevision }) => {
          let baseline: EntityBaseline | undefined;
          if (cursorRevision > 0) {
            if (isGitRepo && rootPath) {
              baseline = await getEntityBaselineFromGit(rootPath, entity.path, cursorRevision);
            }
            if (!baseline) {
              baseline = getSnapshotBaseline(repoName, entity.id, cursorRevision);
            }
          }
          return computeEntityDiff(entity, cursorRevision, baseline);
        }),
      );

      if (!cancelled) {
        setDiffs(computed);
        setLoadingDiffs(false);
      }
    }
    void computeAll();
    return () => {
      cancelled = true;
    };
  }, [unreviewed, isGitRepo, folderHandle, repoName]);

  function pushSnapshot(
    currentFiles: VirtualFile[],
    currentDirty: Set<string>,
    currentPending: PendingChangesState,
  ) {
    setUndoStack((prev) => [
      ...prev.slice(-29),
      { files: currentFiles, dirtyPaths: Array.from(currentDirty), pending: currentPending },
    ]);
    setRedoStack([]);
  }

  function applyLoadedFolder(loaded: LoadedFolder | null) {
    if (!loaded) return;
    setLoadError(null);
    setStatusMessage(null);
    setRawParseError(null);
    setRepoName(loaded.name);
    setFolderHandle(loaded.handle);
    setSavedFiles(loaded.files);
    setFiles(loaded.files);
    setDirtyPaths(new Set());
    setPending(createEmptyPendingChanges());
    setUndoStack([]);
    setRedoStack([]);
    setLastDeliveries([]);

    const nextIndex = indexStoryFiles(loaded.files);
    captureEntitySnapshots(loaded.name, toReviewSnapshots(nextIndex));

    const first = nextIndex.entitiesByKey.values().next().value;
    setSelectedKey(first ? first.key : null);
    setViewMode("navigator");

    if (loaded.handle.mode === "tauri") {
      void isGitRepoAvailable(loaded.handle.rootPath).then(setIsGitRepo);
    } else {
      setIsGitRepo(false);
    }
  }

  async function handleOpenFolder() {
    setLoadError(null);
    try {
      if (isTauriRuntime()) {
        applyLoadedFolder(await openFolderViaTauri());
        return;
      }
      if ("showDirectoryPicker" in window) {
        applyLoadedFolder(await openFolderViaBrowserPicker());
        return;
      }
      fileInputRef.current?.click();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleNavigateId(rawId: string) {
    if (!index) return;
    const parsed = parseEntityId(rawId);
    const baseId = parsed ? parsed.baseId : rawId;
    const direct = index.entitiesById.get(baseId);
    if (direct) {
      setSelectedKey(direct.key);
      setViewMode("navigator");
      return;
    }
    const ownerKey = index.subEntityOwners.get(baseId);
    if (ownerKey && index.entitiesByKey.has(ownerKey)) {
      setSelectedKey(ownerKey);
      setViewMode("navigator");
    }
  }

  function handleSelectIssue(issue: ValidationIssue) {
    if (!index) return;
    if (issue.entityKey && index.entitiesByKey.has(issue.entityKey)) {
      setSelectedKey(issue.entityKey);
      setViewMode("navigator");
      return;
    }
    const byPath = index.entitiesByPath.get(issue.entityPath);
    if (byPath) {
      setSelectedKey(byPath.key);
      setViewMode("navigator");
    }
  }

  const handleEntityEdit = useCallback(
    (nextData: Record<string, unknown>, nextBody?: string) => {
      if (!files || !selectedEntity) return;
      const effectiveAuthor = author.trim() || "eric";
      pushSnapshot(files, dirtyPaths, pending);

      const result = applyEntityEdit(selectedEntity, nextData, {
        author: effectiveAuthor,
        nextBody,
      });

      const reanchored = index
        ? reanchorNotesForEntityData(selectedEntity.id, result.nextData, index.notes)
        : { updatedNotes: [], updatedFiles: [] };
      const updatedFiles = [result.file, ...reanchored.updatedFiles];
      const nextFiles = mergeVirtualFiles(files, updatedFiles);
      const nextDirty = new Set(dirtyPaths);
      for (const f of updatedFiles) nextDirty.add(f.path);

      const nextPending = recordEntityEdit(pending, {
        entityId: selectedEntity.id,
        filePath: selectedEntity.path,
        beforeData: selectedEntity.data,
        afterData: result.nextData,
        beforeBody: nextBody !== undefined ? selectedEntity.body : undefined,
        afterBody: nextBody,
        baseRevision: result.baseRevision,
        newRevision: result.newRevision,
        author: effectiveAuthor,
      });

      setFiles(nextFiles);
      setDirtyPaths(nextDirty);
      setPending(nextPending);
      setStatusMessage(null);
    },
    [files, index, selectedEntity, author, dirtyPaths, pending],
  );

  function handleSceneProseChange(sourcePath: string, isExternalFile: boolean, nextProse: string) {
    if (!files || !selectedEntity) return;
    const effectiveAuthor = author.trim() || "eric";
    if (!isExternalFile) {
      handleEntityEdit(selectedEntity.data, nextProse);
      return;
    }

    pushSnapshot(files, dirtyPaths, pending);
    const prevFile = files.find((f) => f.path === sourcePath);
    const editRes = applyEntityEdit(selectedEntity, selectedEntity.data, {
      author: effectiveAuthor,
    });
    const nextFiles = mergeVirtualFiles(files, [
      editRes.file,
      { path: sourcePath, content: nextProse },
    ]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(editRes.file.path);
    nextDirty.add(sourcePath);

    const nextPending = recordEntityEdit(pending, {
      entityId: selectedEntity.id,
      filePath: sourcePath,
      beforeData: selectedEntity.data,
      afterData: editRes.nextData,
      beforeBody: prevFile?.content ?? "",
      afterBody: nextProse,
      baseRevision: editRes.baseRevision,
      newRevision: editRes.newRevision,
      author: effectiveAuthor,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setStatusMessage(null);
  }

  function handleMoveScene(sceneId: string, toChapterId: string | "unplaced", toIndex: number) {
    if (!files || !index) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = moveScene(index, {
      sceneId,
      toChapterId,
      toIndex,
      author: effectiveAuthor,
    });
    if (res.updatedFiles.length === 0) return;

    const nextFiles = mergeVirtualFiles(files, res.updatedFiles);
    const nextDirty = new Set(dirtyPaths);
    for (const f of res.updatedFiles) nextDirty.add(f.path);

    const nextPending = recordMove(pending, {
      entityId: res.move.entity_id,
      filePath: res.move.file_path,
      fromParent: res.move.from_parent,
      toParent: res.move.to_parent,
      fromIndex: res.move.from_index,
      toIndex: res.move.to_index,
      author: effectiveAuthor,
      timestamp: res.move.timestamp,
      reviewFlags: res.reviewFlags,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setStatusMessage(null);
  }

  function handleMoveChapter(
    chapterId: string,
    toBookId: string,
    toActId: string | undefined,
    toIndex: number,
  ) {
    if (!files || !index) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = moveChapter(index, {
      chapterId,
      toBookId,
      toActId,
      toIndex,
      author: effectiveAuthor,
    });

    const nextFiles = mergeVirtualFiles(files, res.updatedFiles);
    const nextDirty = new Set(dirtyPaths);
    for (const f of res.updatedFiles) nextDirty.add(f.path);

    const nextPending = recordMove(pending, {
      entityId: res.move.entity_id,
      filePath: res.move.file_path,
      fromParent: res.move.from_parent,
      toParent: res.move.to_parent,
      fromIndex: res.move.from_index,
      toIndex: res.move.to_index,
      author: effectiveAuthor,
      timestamp: res.move.timestamp,
      reviewFlags: res.reviewFlags,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setStatusMessage(null);
  }

  function handleReorderBook(seriesId: string, bookId: string, toIndex: number) {
    if (!files || !index) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = reorderBookInSeries(index, {
      seriesId,
      bookId,
      toIndex,
      author: effectiveAuthor,
    });

    const nextFiles = mergeVirtualFiles(files, res.updatedFiles);
    const nextDirty = new Set(dirtyPaths);
    for (const f of res.updatedFiles) nextDirty.add(f.path);

    const nextPending = recordMove(pending, {
      entityId: res.move.entity_id,
      filePath: res.move.file_path,
      fromParent: res.move.from_parent,
      toParent: res.move.to_parent,
      fromIndex: res.move.from_index,
      toIndex: res.move.to_index,
      author: effectiveAuthor,
      timestamp: res.move.timestamp,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setStatusMessage(null);
  }

  function handleUndo() {
    if (!files || undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, { files, dirtyPaths: Array.from(dirtyPaths), pending }]);
    setUndoStack((u) => u.slice(0, -1));
    setFiles(prev.files);
    setDirtyPaths(new Set(prev.dirtyPaths));
    setPending(prev.pending);
  }

  function handleRedo() {
    if (!files || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, { files, dirtyPaths: Array.from(dirtyPaths), pending }]);
    setRedoStack((r) => r.slice(0, -1));
    setFiles(next.files);
    setDirtyPaths(new Set(next.dirtyPaths));
    setPending(next.pending);
  }

  function handleDiscardAll() {
    setFiles(savedFiles);
    setDirtyPaths(new Set());
    setPending(createEmptyPendingChanges());
    setUndoStack([]);
    setRedoStack([]);
    setRawParseError(null);
    setStatusMessage("Discarded unsaved changes.");
  }

  async function handleSave() {
    if (!files || !folderHandle || dirtyPaths.size === 0 || hasParseError) return;
    try {
      const filesToWrite = files.filter((f) => dirtyPaths.has(f.path));
      let nextFiles = files;

      const hasMovesOrFlags =
        pending.items.some((i) => i.op === "move" || isNoteChangeItem(i)) ||
        pending.reviewFlags.length > 0;
      if (hasMovesOrFlags) {
        const mergedPending = mergePendingMoves(persistedPending, pending);
        const pendingFile: VirtualFile = {
          path: PENDING_FILE_PATH,
          content: serializePendingChanges(mergedPending),
        };
        filesToWrite.push(pendingFile);
        nextFiles = mergeVirtualFiles(files, [pendingFile]);
      }

      await writeFilesToFolder(folderHandle, filesToWrite);
      setFiles(nextFiles);
      setSavedFiles(nextFiles);
      setDirtyPaths(new Set());
      setPending(createEmptyPendingChanges());
      setStatusMessage(`Saved ${filesToWrite.length} file(s).`);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleCreateNote(input: {
    title: string;
    kind: NoteKind;
    body: string;
    anchors: NoteAnchor[];
  }) {
    if (!files || !index) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = createNote(
      {
        title: input.title,
        author: effectiveAuthor,
        kind: input.kind,
        anchors: input.anchors,
        body: input.body,
      },
      index.notes,
    );

    const nextFiles = mergeVirtualFiles(files, [res.file]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(res.file.path);

    const nextPending = recordNoteActivity(pending, {
      noteId: res.note.id,
      filePath: res.file.path,
      action: "create",
      before: null,
      after: { status: res.note.status, kind: res.note.kind, anchors: res.note.anchors },
      author: effectiveAuthor,
      timestamp: res.note.created_at,
      summary: `created ${res.note.kind} note`,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setFocusedNoteId(res.note.id);
    setStatusMessage(`Added ${res.note.id}.`);
  }

  function handleReplyNote(note: NoteEntity, replyBody: string) {
    if (!files) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = replyToNote(note, { author: effectiveAuthor, body: replyBody });
    const nextFiles = mergeVirtualFiles(files, [res.file]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(res.file.path);

    const nextPending = recordNoteActivity(pending, {
      noteId: note.id,
      filePath: res.file.path,
      action: "reply",
      before: { reply_count: note.replies.length },
      after: { reply_count: res.note.replies.length, latest_reply: replyBody },
      author: effectiveAuthor,
      summary: "replied to note",
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setFocusedNoteId(note.id);
    setStatusMessage(`Replied to ${note.id}.`);
  }

  function handleSetNoteStatus(
    note: NoteEntity,
    status: NoteStatus,
    resolvedByChangeSet?: string,
  ) {
    if (!files) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = setNoteStatus(note, status, { resolvedByChangeSet });
    const nextFiles = mergeVirtualFiles(files, [res.file]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(res.file.path);

    const action =
      status === "resolved" ? "resolve" : status === "wontfix" ? "wontfix" : "reopen";
    const nextPending = recordNoteActivity(pending, {
      noteId: note.id,
      filePath: res.file.path,
      action,
      before: { status: note.status },
      after: {
        status: res.note.status,
        ...(res.note.resolved_by_change_set
          ? { resolved_by_change_set: res.note.resolved_by_change_set }
          : {}),
      },
      author: effectiveAuthor,
      summary: `marked ${status}`,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setStatusMessage(`Marked ${note.id} as ${status}.`);
  }

  function handleUpdateAnchorPath(note: NoteEntity, anchorIndex: number, nextFieldPath: string) {
    if (!files) return;
    pushSnapshot(files, dirtyPaths, pending);

    const res = updateNoteAnchorPath(note, anchorIndex, nextFieldPath);
    const nextFiles = mergeVirtualFiles(files, [res.file]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(res.file.path);

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setStatusMessage(`Updated anchor path on ${note.id} to ${nextFieldPath}.`);
  }

  async function handleSaveParticipants(next: ParticipantConfig[]) {
    await saveParticipants(next);
    setParticipants(next);
    if (next.length > 0 && !next.some((p) => p.id === activeParticipantId)) {
      setActiveParticipantId(next[0].id);
    }
    setStatusMessage("Saved participant settings locally.");
  }

  async function handleMarkReviewed(participantId: string, entityIds: string[]) {
    if (!files || !folderHandle || folderHandle.mode === "readonly") return;
    const idSet = new Set(entityIds);
    const targets = entitySnapshots.filter((e) => idSet.has(e.id));
    if (targets.length === 0) return;

    const nextReviews = markEntitiesReviewed(
      reviewsMap,
      participantId,
      targets.map((t) => ({ id: t.id, revision: t.revision })),
    );
    const schemaErrors = validateReviewsMap(nextReviews);
    if (schemaErrors.length > 0) {
      setLoadError(`reviews.json validation failed: ${schemaErrors[0].message}`);
      return;
    }

    const reviewsFile: VirtualFile = {
      path: REVIEWS_FILE_PATH,
      content: serializeReviewsMap(nextReviews),
    };

    try {
      await writeFilesToFolder(folderHandle, [reviewsFile]);
      captureEntitySnapshots(repoName, targets);
      const nextFiles = mergeVirtualFiles(files, [reviewsFile]);
      setFiles(nextFiles);
      setSavedFiles((prev) => mergeVirtualFiles(prev, [reviewsFile]));
      setStatusMessage(`Marked ${targets.length} entity(ies) reviewed for ${participantId}.`);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleNotifyUpdate(notifyIds: string[], summaryNote: string) {
    if (!files || !folderHandle) return;
    const effectiveAuthor = author.trim() || "eric";
    const combinedPending = mergePendingMoves(persistedPending, pending);
    const existingIds = changeSetLog.map((e) => e.payload.id);
    const changeSetId = nextChangeSetId(existingIds);

    const payload = buildChangeSetFromDiffs(diffs, combinedPending, {
      id: changeSetId,
      repoSlug: repoName || "story-repo",
      author: effectiveAuthor,
      notify: notifyIds,
      summaryNote: summaryNote || undefined,
    });

    if (payload.changes.length === 0) {
      throw new Error("No field, prose, or move changes to include in the change-set.");
    }

    const validationErrors = validateChangeSet(payload);
    if (validationErrors.length > 0) {
      throw new Error(
        `Change-set schema validation failed: ${validationErrors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
      );
    }

    const targetParticipants = participants.filter((p) => notifyIds.includes(p.id));
    const results = await sendChangeSetWebhooks(payload, targetParticipants);
    setLastDeliveries(results);
    if (summaryNote) setLastSummaryNote(summaryNote);

    const logFile: VirtualFile = {
      path: changeSetLogPath(payload.id),
      content: `${JSON.stringify(payload, null, 2)}\n`,
    };
    const clearedPendingFile: VirtualFile = {
      path: PENDING_FILE_PATH,
      content: serializePendingChanges(createEmptyPendingChanges()),
    };

    const metaFiles = [logFile, clearedPendingFile];
    if (folderHandle.mode !== "readonly") {
      await writeFilesToFolder(folderHandle, metaFiles);
    }

    const nextFiles = mergeVirtualFiles(files, metaFiles);
    setFiles(nextFiles);
    setSavedFiles((prev) => mergeVirtualFiles(prev, metaFiles));
    setPending((prev) => ({
      items: prev.items.filter((i) => i.op !== "move" && !isNoteChangeItem(i)),
      reviewFlags: [],
    }));
    setStatusMessage(`Logged change-set ${payload.id}.`);
  }

  async function handleResendChangeSet(entry: ChangeSetLogEntry, notifyIds: string[]) {
    const targetParticipants = participants.filter((p) => notifyIds.includes(p.id));
    const results = await sendChangeSetWebhooks(entry.payload, targetParticipants);
    setLastDeliveries(results);
    setStatusMessage(`Resent change-set ${entry.payload.id}.`);
  }

  async function handleCommit(message: string) {
    if (!folderHandle || folderHandle.mode !== "tauri") {
      return { ok: false, output: "Commit is only available in desktop mode." };
    }
    const res = await commitStoryRepoChanges(folderHandle.rootPath, message);
    if (res.ok) {
      setStatusMessage("Committed changes locally (not pushed).");
    }
    return res;
  }

  const canWriteRepo = Boolean(folderHandle && folderHandle.mode !== "readonly");
  const canSave = canWriteRepo && dirtyPaths.size > 0 && !hasParseError;
  const pendingMoveCount =
    persistedPending.items.filter((i) => i.op === "move").length +
    pending.items.filter((i) => i.op === "move").length;
  const pendingNoteCount =
    persistedPending.items.filter(isNoteChangeItem).length +
    pending.items.filter(isNoteChangeItem).length;
  const changesBadgeCount = unreviewed.length + pendingMoveCount + pendingNoteCount;

  return (
    <div className="app-shell">
      <header className="topbar">
        <span className="topbar-title">Storyboard Editor</span>
        <button type="button" className="btn" onClick={handleOpenFolder}>
          Open Story Folder
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => setShowParticipantsModal(true)}
        >
          Participants ({participants.filter((p) => p.enabled).length})
        </button>
        <input
          ref={fileInputRef}
          type="file"
          style={{ display: "none" }}
          multiple
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          onChange={async (e) => {
            if (e.target.files) {
              applyLoadedFolder(await loadFolderFromFileList(e.target.files));
            }
          }}
        />
        {index && (
          <>
            <div className="mode-toggle">
              <button
                type="button"
                className={`btn btn-xs ${viewMode === "navigator" ? "btn-active" : ""}`}
                onClick={() => setViewMode("navigator")}
              >
                Navigator
              </button>
              <button
                type="button"
                className={`btn btn-xs ${viewMode === "board" ? "btn-active" : ""}`}
                onClick={() => setViewMode("board")}
              >
                Scene Board
              </button>
              <button
                type="button"
                className={`btn btn-xs ${viewMode === "changes" ? "btn-active" : ""}`}
                onClick={() => setViewMode("changes")}
              >
                Changes ({changesBadgeCount})
              </button>
              <button
                type="button"
                className={`btn btn-xs ${viewMode === "notes" ? "btn-active" : ""}`}
                onClick={() => setViewMode("notes")}
              >
                Notes ({totalOpenNotes})
              </button>
            </div>
            <label className="author-field" title="Author name written to updated_by on save">
              <span>Author:</span>
              <input
                type="text"
                className="field-input field-input-xs"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn btn-xs"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Undo"
            >
              Undo
            </button>
            <button
              type="button"
              className="btn btn-xs"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Redo"
            >
              Redo
            </button>
            <button
              type="button"
              className="btn btn-primary btn-xs"
              disabled={!canSave}
              onClick={handleSave}
              title={
                hasParseError
                  ? "Fix YAML/JSON parse errors before saving"
                  : !canWriteRepo
                    ? "Read-only fallback mode"
                    : "Save changed files to disk"
              }
            >
              Save ({dirtyPaths.size})
            </button>
          </>
        )}
        {repoName && (
          <span className="topbar-meta">
            {repoName} · {index ? index.entitiesByKey.size : 0} entities
            {statusMessage ? ` · ${statusMessage}` : ""}
          </span>
        )}
      </header>

      {loadError && <div className="error-banner">{loadError}</div>}

      {!index || !outline ? (
        <div className="welcome">
          <div>
            <h2>Open a story repository to begin</h2>
            <p>
              Select a local story-ip-repo-workflow folder (such as <code>fixtures/sample-story</code>)
              to edit entities, reorder scenes, track changes, and notify participants.
            </p>
            <button type="button" className="btn btn-primary" onClick={handleOpenFolder}>
              Open Story Folder
            </button>
          </div>
        </div>
      ) : viewMode === "board" ? (
        <div className="board-shell">
          <SceneBoard
            outline={outline}
            index={index}
            selectedKey={selectedKey}
            onSelectEntity={(key) => {
              setSelectedKey(key);
              setViewMode("navigator");
            }}
            onMoveScene={handleMoveScene}
          />
          <ValidationPanel issues={issues} onSelectIssue={handleSelectIssue} />
        </div>
      ) : viewMode === "notes" ? (
        <>
          <NotesInbox
            index={index}
            resolutions={noteResolutions}
            latestChangeSetId={latestChangeSetId}
            onNavigateEntity={(entityId, noteId) => {
              handleNavigateId(entityId);
              setFocusedNoteId(noteId ?? null);
              setViewMode("navigator");
            }}
            onReplyNote={handleReplyNote}
            onSetNoteStatus={handleSetNoteStatus}
            onUpdateAnchorPath={handleUpdateAnchorPath}
          />
          <ValidationPanel issues={issues} onSelectIssue={handleSelectIssue} />
        </>
      ) : viewMode === "changes" ? (
        <>
          <ChangesPanel
            participants={participants}
            activeParticipantId={activeParticipantId}
            onChangeActiveParticipant={setActiveParticipantId}
            diffs={diffs}
            loadingDiffs={loadingDiffs}
            unsavedPending={pending}
            persistedPending={persistedPending}
            changeSetLog={changeSetLog}
            lastDeliveries={lastDeliveries}
            lastSummaryNote={lastSummaryNote}
            canWriteRepo={canWriteRepo}
            isDesktop={isDesktop}
            isGitRepo={isGitRepo}
            hasUnsavedEdits={dirtyPaths.size > 0}
            onSelectEntityId={handleNavigateId}
            onDiscardUnsaved={handleDiscardAll}
            onMarkReviewed={handleMarkReviewed}
            onNotifyUpdate={handleNotifyUpdate}
            onResendChangeSet={handleResendChangeSet}
            onCommit={handleCommit}
            onOpenParticipants={() => setShowParticipantsModal(true)}
          />
          <ValidationPanel issues={issues} onSelectIssue={handleSelectIssue} />
        </>
      ) : (
        <>
          <div className="main-grid">
            <aside className="pane">
              <div className="pane-header">
                <span>Outline</span>
                {unreviewed.length > 0 && (
                  <span
                    className="badge badge-unrev"
                    title={`${unreviewed.length} unreviewed for ${activeParticipant?.name ?? activeParticipantId}`}
                  >
                    {unreviewed.length} unrev
                  </span>
                )}
              </div>
              <OutlineTree
                outline={outline}
                index={index}
                selectedKey={selectedKey}
                errorCountByKey={errorCountByKey}
                unreviewedEntityIds={unreviewedEntityIds}
                activeParticipantName={activeParticipant?.name}
                onSelect={setSelectedKey}
                onReorderBook={handleReorderBook}
                onMoveChapter={handleMoveChapter}
              />
            </aside>

            <main className="pane">
              {selectedEntity ? (
                <>
                  <div className="detail-header">
                    <div className="detail-title-row">
                      <h2 className="detail-title">{selectedEntity.title}</h2>
                      <span className="pill">{selectedEntity.kind}</span>
                      {selectedEntity.canonStatus && (
                        <span className="pill">{selectedEntity.canonStatus}</span>
                      )}
                      {selectedEntity.id && (
                        <span className="pill pill-id">{selectedEntity.id}</span>
                      )}
                      {dirtyPaths.has(selectedEntity.path) && (
                        <span className="pill pill-dirty">modified</span>
                      )}
                      {unreviewedEntityIds.has(selectedEntity.id) && (
                        <span className="pill pill-unrev">
                          unreviewed ({activeParticipant?.name ?? activeParticipantId})
                        </span>
                      )}
                    </div>
                    <div className="detail-path">{selectedEntity.path}</div>
                  </div>

                  <div className="tabs">
                    <button
                      type="button"
                      className={`tab ${activeTab === "form" ? "active" : ""}`}
                      onClick={() => setActiveTab("form")}
                    >
                      Form
                    </button>
                    <button
                      type="button"
                      className={`tab ${activeTab === "prose" ? "active" : ""}`}
                      onClick={() => setActiveTab("prose")}
                    >
                      Prose
                    </button>
                    <button
                      type="button"
                      className={`tab ${activeTab === "raw" ? "active" : ""}`}
                      onClick={() => setActiveTab("raw")}
                    >
                      Raw YAML / JSON
                    </button>
                  </div>

                  {activeTab === "form" && (
                    <EntityForm
                      entity={selectedEntity}
                      index={index}
                      issues={issues}
                      entityNotes={index.notesByEntityId.get(selectedEntity.id) ?? []}
                      onNavigateId={handleNavigateId}
                      onChangeData={(nextData) => handleEntityEdit(nextData)}
                      onAddFieldNote={(fieldPath) =>
                        setNoteDraftTarget({ entityId: selectedEntity.id, fieldPath })
                      }
                      onSelectNote={(noteId) => setFocusedNoteId(noteId)}
                    />
                  )}
                  {activeTab === "prose" && (
                    <ProsePane
                      entity={selectedEntity}
                      index={index}
                      proseNotes={(index.notesByEntityId.get(selectedEntity.id) ?? []).filter((n) =>
                        n.anchors.some(
                          (a) => a.entity_id === selectedEntity.id && a.field_path === "body",
                        ),
                      )}
                      resolutions={noteResolutions}
                      onNavigateId={handleNavigateId}
                      onChangeSceneProse={handleSceneProseChange}
                      onChangeEntityBody={(nextBody) => handleEntityEdit(selectedEntity.data, nextBody)}
                      onAddProseNote={(quote) =>
                        setNoteDraftTarget({
                          entityId: selectedEntity.id,
                          fieldPath: "body",
                          quote,
                        })
                      }
                      onSelectNote={(noteId) => setFocusedNoteId(noteId)}
                    />
                  )}
                  {activeTab === "raw" && (
                    <RawView
                      entity={selectedEntity}
                      onApplyRaw={(nextData, nextBody) => handleEntityEdit(nextData, nextBody)}
                      onParseErrorChange={setRawParseError}
                    />
                  )}
                </>
              ) : (
                <div className="empty-state">Select an entity from the outline.</div>
              )}
            </main>

            <aside className="pane">
              <div className="pane-header">References &amp; Notes</div>
              {selectedEntity ? (
                <ReferencesPanel
                  entity={selectedEntity}
                  index={index}
                  onSelectKey={setSelectedKey}
                  onNavigateId={handleNavigateId}
                >
                  <NotesPanel
                    entity={selectedEntity}
                    notes={index.notesByEntityId.get(selectedEntity.id) ?? []}
                    resolutions={noteResolutions}
                    author={author}
                    latestChangeSetId={latestChangeSetId}
                    focusedNoteId={focusedNoteId}
                    draftTarget={noteDraftTarget}
                    onClearDraftTarget={() => setNoteDraftTarget(null)}
                    onCreateNote={handleCreateNote}
                    onReplyNote={handleReplyNote}
                    onSetNoteStatus={handleSetNoteStatus}
                    onUpdateAnchorPath={handleUpdateAnchorPath}
                  />
                </ReferencesPanel>
              ) : (
                <div className="empty-state">No entity selected.</div>
              )}
            </aside>
          </div>

          <ValidationPanel issues={issues} onSelectIssue={handleSelectIssue} />
        </>
      )}

      {showParticipantsModal && (
        <ParticipantsSettings
          participants={participants}
          isDesktop={isDesktop}
          onSave={handleSaveParticipants}
          onClose={() => setShowParticipantsModal(false)}
        />
      )}
    </div>
  );
}
