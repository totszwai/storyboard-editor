import { useCallback, useMemo, useRef, useState } from "react";
import { parseEntityId } from "@storyboard-editor/schema";
import {
  applyEntityEdit,
  buildStoryOutline,
  indexStoryFiles,
  moveChapter,
  moveScene,
  reorderBookInSeries,
  validateStoryIndex,
  type StoryIndex,
  type ValidationIssue,
  type VirtualFile,
} from "@storyboard-editor/repo";
import {
  createEmptyPendingChanges,
  recordEntityEdit,
  recordMove,
  type PendingChangesState,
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
import { OutlineTree } from "./features/outline-tree/OutlineTree.js";
import { EntityForm } from "./features/entity-form/EntityForm.js";
import { RawView } from "./features/raw-view/RawView.js";
import { ProsePane } from "./features/prose-pane/ProsePane.js";
import { ReferencesPanel } from "./features/references-panel/ReferencesPanel.js";
import { ValidationPanel } from "./features/validation-panel/ValidationPanel.js";
import { SceneBoard } from "./features/scene-board/SceneBoard.js";
import { ChangesPanel } from "./features/changes-panel/ChangesPanel.js";

type DetailTab = "form" | "prose" | "raw";
type ViewMode = "navigator" | "board";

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

export function App() {
  const [repoName, setRepoName] = useState<string>("");
  const [folderHandle, setFolderHandle] = useState<FolderHandle | null>(null);
  const [savedFiles, setSavedFiles] = useState<VirtualFile[]>([]);
  const [files, setFiles] = useState<VirtualFile[] | null>(null);
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingChangesState>(createEmptyPendingChanges);
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);

  const [author, setAuthor] = useState<string>("eric");
  const [viewMode, setViewMode] = useState<ViewMode>("navigator");
  const [showChanges, setShowChanges] = useState<boolean>(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>("form");
  const [rawParseError, setRawParseError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const index: StoryIndex | null = useMemo(
    () => (files ? indexStoryFiles(files) : null),
    [files],
  );
  const outline = useMemo(() => (index ? buildStoryOutline(index) : null), [index]);
  const issues = useMemo(() => (index ? validateStoryIndex(index) : []), [index]);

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

  const selectedEntity = selectedKey && index ? (index.entitiesByKey.get(selectedKey) ?? null) : null;

  function pushSnapshot(currentFiles: VirtualFile[], currentDirty: Set<string>, currentPending: PendingChangesState) {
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
    const nextIndex = indexStoryFiles(loaded.files);
    const first = nextIndex.entitiesByKey.values().next().value;
    setSelectedKey(first ? first.key : null);
    setActiveTab("form");
    setViewMode("navigator");
  }

  async function handleOpenFolder() {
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

      const nextFiles = mergeVirtualFiles(files, [result.file]);
      const nextDirty = new Set(dirtyPaths);
      nextDirty.add(result.file.path);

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
    [files, selectedEntity, author, dirtyPaths, pending],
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
    setRedoStack((r) => [
      ...r,
      { files, dirtyPaths: Array.from(dirtyPaths), pending },
    ]);
    setUndoStack((u) => u.slice(0, -1));
    setFiles(prev.files);
    setDirtyPaths(new Set(prev.dirtyPaths));
    setPending(prev.pending);
  }

  function handleRedo() {
    if (!files || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [
      ...u,
      { files, dirtyPaths: Array.from(dirtyPaths), pending },
    ]);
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
      const dirtyFiles = files.filter((f) => dirtyPaths.has(f.path));
      await writeFilesToFolder(folderHandle, dirtyFiles);
      setSavedFiles(files);
      setDirtyPaths(new Set());
      setPending(createEmptyPendingChanges());
      setStatusMessage(`Saved ${dirtyFiles.length} file(s).`);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  const canSave =
    Boolean(folderHandle && folderHandle.mode !== "readonly") &&
    dirtyPaths.size > 0 &&
    !hasParseError;

  return (
    <div className="app-shell">
      <header className="topbar">
        <span className="topbar-title">Storyboard Editor</span>
        <button type="button" className="btn" onClick={handleOpenFolder}>
          Open Story Folder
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
              className={`btn btn-xs ${showChanges ? "btn-active" : ""}`}
              onClick={() => setShowChanges((v) => !v)}
            >
              Unsaved changes ({pending.items.length})
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canSave}
              onClick={handleSave}
              title={
                hasParseError
                  ? "Fix parse errors before saving"
                  : folderHandle?.mode === "readonly"
                    ? "Opened in read-only fallback mode"
                    : "Save dirty files to disk"
              }
            >
              Save{dirtyPaths.size > 0 ? ` (${dirtyPaths.size})` : ""}
            </button>
          </>
        )}
        <span className="topbar-meta">
          {repoName ? repoName : "No folder opened"}
          {statusMessage ? ` · ${statusMessage}` : ""}
          {loadError ? ` · Error: ${loadError}` : ""}
        </span>
      </header>

      {showChanges && index && (
        <ChangesPanel
          pending={pending}
          onSelectEntityId={handleNavigateId}
          onDiscard={handleDiscardAll}
        />
      )}

      {!index || !outline ? (
        <div className="empty-state">
          Open a <code>story-ip-repo-workflow</code> folder to navigate, edit, and reorder entities.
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
      ) : (
        <>
          <div className="main-grid">
            <aside className="pane">
              <div className="pane-header">Outline</div>
              <OutlineTree
                outline={outline}
                index={index}
                selectedKey={selectedKey}
                errorCountByKey={errorCountByKey}
                onSelect={setSelectedKey}
                onReorderBook={handleReorderBook}
                onMoveChapter={handleMoveChapter}
              />
            </aside>

            <main className="pane">
              {selectedEntity ? (
                <>
                  <div className="entity-header">
                    <div>
                      <div className="entity-title">
                        {selectedEntity.title}
                        {dirtyPaths.has(selectedEntity.path) && (
                          <span className="badge badge-warn" style={{ marginLeft: 8 }}>
                            modified
                          </span>
                        )}
                      </div>
                      <div className="entity-path">
                        {selectedEntity.id} · {selectedEntity.kind} · {selectedEntity.path}
                      </div>
                    </div>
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
                      {selectedEntity.kind === "chapter" ? "Draft (read-only)" : "Prose"}
                    </button>
                    <button
                      type="button"
                      className={`tab ${activeTab === "raw" ? "active" : ""}`}
                      onClick={() => setActiveTab("raw")}
                    >
                      Raw YAML
                    </button>
                  </div>

                  {activeTab === "form" && (
                    <EntityForm
                      entity={selectedEntity}
                      index={index}
                      issues={issues}
                      onNavigateId={handleNavigateId}
                      onChangeData={(nextData) => handleEntityEdit(nextData)}
                    />
                  )}
                  {activeTab === "prose" && (
                    <ProsePane
                      entity={selectedEntity}
                      index={index}
                      onNavigateId={handleNavigateId}
                      onChangeSceneProse={handleSceneProseChange}
                      onChangeEntityBody={(nextBody) => handleEntityEdit(selectedEntity.data, nextBody)}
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
                />
              ) : (
                <div className="empty-state">No entity selected.</div>
              )}
            </aside>
          </div>

          <ValidationPanel issues={issues} onSelectIssue={handleSelectIssue} />
        </>
      )}
    </div>
  );
}
