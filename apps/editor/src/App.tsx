import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseEntityId } from "@storyboard-editor/schema";
import {
  applyEntityEdit,
  buildStubSheet,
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
  buildChangeSetFromPending,
  changeSetLogPath,
  CHANGESETS_DIR_PATH,
  computeEntityDiff,
  createEmptyPendingChanges,
  DELIVERIES_FILE_PATH,
  assignReviewKeys,
  excludeAuthorItems,
  findUnreviewedByOthers,
  findUnreviewedEntities,
  forgetChangeSetDeliveries,
  withSeededReviewer,
  isNoteChangeItem,
  markEntitiesReviewed,
  mergePendingChanges,
  nextUnusedChangeSetId,
  NOTHING_TO_SEND,
  parseDeletedChangeSetIds,
  parseChangeSetDeliveries,
  parsePendingChanges,
  parseReviewsMap,
  PENDING_FILE_PATH,
  recordChangeSetDeliveries,
  recordEntityEdit,
  recordMove,
  recordNoteActivity,
  recordCreatedSheet,
  REVIEWS_FILE_PATH,
  serializeChangeSetDeliveries,
  serializePendingChanges,
  serializeReviewsMap,
  validateChangeSet,
  validateReviewsMap,
  type ChangeSetDeliveriesMap,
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
  createNote,
  editNoteBody,
  reanchorNotesForEntityData,
  replyToNote,
  replaceRange,
  setSuggestionFieldValue,
  evaluateSuggestion,
  getSuggestionProposedText,
  resolveNoteAnchors,
  setNoteStatus,
  updateNoteAnchorPath,
  clearReadByForEditedNoteBodies,
  markNoteRead,
  markNoteUnread,
  type NoteAnchorResolution,
  type NoteKind,
  type NoteStatus,
} from "@storyboard-editor/notes";
import {
  isTauriRuntime,
  loadFolderFromFileList,
  openFolderViaBrowserPicker,
  openFolderViaTauri,
  type FolderHandle,
  type LoadedFolder,
} from "./folderLoader.js";
import { deleteFileFromFolder, writeFilesToFolder } from "./folderWriter.js";
import { conflictMessage } from "./diskRefresh.js";
import { useDiskRefresh } from "./useDiskRefresh.js";
import {
  forgetLastFolder,
  hasFolderPermission,
  loadLastFolder,
  readLastFolder,
  rememberLastFolder,
  requestFolderPermission,
  type LastFolder,
} from "./lastFolder.js";
import { DEFAULT_PARTICIPANTS, loadParticipants, saveParticipants } from "./participantsConfig.js";
import type { TtsSettings } from "@storyboard-editor/tts";
import { loadTtsSettings, saveTtsSettings } from "./features/read-aloud/ttsSettings.js";
import { getSharedKokoroEngine } from "./features/read-aloud/kokoroEngine.js";
import { captureEntitySnapshots, getSnapshotBaseline } from "./snapshots.js";
import {
  commitStoryRepoChanges,
  getEntityBaselineFromGit,
  checkGitRepo,
} from "./gitService.js";
import { sendChangeSetWebhooks } from "./webhookClient.js";
import { ActivityBar, type SidebarView } from "./features/activity-bar/ActivityBar.js";
import { ExplorerSidebar } from "./features/explorer/ExplorerSidebar.js";
import { summarizeEntityIssues } from "./features/explorer/explorerModel.js";
import { SearchSidebar } from "./features/search-sidebar/SearchSidebar.js";
import { SettingsSidebar } from "./features/settings-sidebar/SettingsSidebar.js";
import { checkForAppUpdateOnLaunch } from "./features/updater/appUpdater.js";
import { currentZoomFactor, loadTextSize, useTextSizeEffects } from "./features/text-size/textSize.js";
import { EditorTabs, type EditorTabItem } from "./features/editor-tabs/EditorTabs.js";
import { ReviewTab } from "./features/review-tab/ReviewTab.js";
import { ChangeSetLogList } from "./features/changes-panel/ChangeSetLogList.js";
import { EntityForm } from "./features/entity-form/EntityForm.js";
import { useArtGallery } from "./features/art-gallery/useArtGallery.js";
import { RawView } from "./features/raw-view/RawView.js";
import { ProsePane } from "./features/prose-pane/ProsePane.js";
import { ReferencesPanel } from "./features/references-panel/ReferencesPanel.js";
import { ProblemsPanel } from "./features/problems-panel/ProblemsPanel.js";
import {
  CreateEntryDialog,
  type CreateEntryRequest,
} from "./features/create-entry/CreateEntryDialog.js";
import { findDuplicateEntry } from "./features/create-entry/createEntryModel.js";
import { StatusBar } from "./features/status-bar/StatusBar.js";
import { QuickOpenModal } from "./features/quick-open/QuickOpenModal.js";
import { SceneBoard } from "./features/scene-board/SceneBoard.js";
import { ChangesPanel } from "./features/changes-panel/ChangesPanel.js";
import { NotesPanel, type NoteDraftTarget } from "./features/notes-panel/NotesPanel.js";
import { NotesInbox } from "./features/notes-inbox/NotesInbox.js";
import { useExpandedReadNotes, type NoteReadProps } from "./features/notes-panel/NoteReadControls.js";

type EditorSubView = "split" | "prose" | "form" | "raw";

interface EditorSnapshot {
  files: VirtualFile[];
  dirtyPaths: string[];
  pending: PendingChangesState;
}

const SIDEBAR_WIDTH_KEY = "storyboard-editor:sidebar-width";
const SIDEBAR_COLLAPSED_KEY = "storyboard-editor:sidebar-collapsed";
const RIGHT_PANEL_KEY = "storyboard-editor:right-panel-open";
const RIGHT_PANEL_WIDTH_KEY = "storyboard-editor:right-panel-width";

function readNumberStorage(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const val = Number(raw);
    if (!Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, val));
  } catch {
    return fallback;
  }
}

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "true";
  } catch {
    return fallback;
  }
}

function collectCastCharIds(index: StoryIndex | null): string[] {
  if (!index) return [];
  const ids = new Set<string>();
  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind === "character" && entity.id) ids.add(entity.id);
    if (entity.kind === "scene") {
      const narration = entity.data.narration as { cast_voices?: { char?: string }[] } | undefined;
      if (Array.isArray(narration?.cast_voices)) {
        for (const cv of narration.cast_voices) {
          if (typeof cv?.char === "string" && cv.char.startsWith("char:")) ids.add(cv.char);
        }
      }
    }
  }
  return [...ids].sort();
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
  assignReviewKeys(list);
  return list;
}

function parseChangeSetLogs(
  files: VirtualFile[],
  deliveriesMap: ChangeSetDeliveriesMap,
): ChangeSetLogEntry[] {
  const entries: ChangeSetLogEntry[] = [];
  const prefix = `${CHANGESETS_DIR_PATH}/`;
  for (const file of files) {
    const norm = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!norm.startsWith(prefix) || !norm.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(file.content) as ChangeSetPayload;
      if (parsed && typeof parsed.id === "string" && Array.isArray(parsed.changes)) {
        const deliveries = deliveriesMap[parsed.id];
        entries.push({
          filePath: norm,
          payload: parsed,
          ...(deliveries ? { deliveries } : {}),
        });
      }
    } catch {
      // Ignore malformed log files
    }
  }
  entries.sort((a, b) => b.payload.created_at.localeCompare(a.payload.created_at));
  return entries;
}

export function App() {
  const [repoName, setRepoName] = useState<string>("");
  const [folderHandle, setFolderHandle] = useState<FolderHandle | null>(null);
  const [savedFiles, setSavedFiles] = useState<VirtualFile[]>([]);
  const [files, setFiles] = useState<VirtualFile[] | null>(null);
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(() => new Set());
  const [pending, setPending] = useState<PendingChangesState>(() => createEmptyPendingChanges());
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);
  const [author, setAuthor] = useState<string>("eric");
  const [ttsSettings, setTtsSettings] = useState<TtsSettings>(() => loadTtsSettings());
  const [textSize, setTextSize] = useState<number>(() => loadTextSize());
  useEffect(() => checkForAppUpdateOnLaunch(), []);
  const changeTextSize = useTextSizeEffects(textSize, setTextSize);
  const handleChangeTtsSettings = useCallback((next: TtsSettings) => {
    setTtsSettings(next);
    saveTtsSettings(next);
  }, []);
  useEffect(() => {
    getSharedKokoroEngine().setBackend(ttsSettings.backend);
  }, [ttsSettings.backend]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saveStateTimerRef = useRef<number | null>(null);
  const [rawParseError, setRawParseError] = useState<string | null>(null);

  // VS Code-style shell state
  const [sidebarView, setSidebarView] = useState<SidebarView>("explorer");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    readBoolStorage(SIDEBAR_COLLAPSED_KEY, false),
  );
  const [sidebarWidth, setSidebarWidth] = useState<number>(() =>
    readNumberStorage(SIDEBAR_WIDTH_KEY, 290, 200, 560),
  );
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() =>
    readNumberStorage(RIGHT_PANEL_WIDTH_KEY, 310, 220, 640),
  );
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() =>
    readBoolStorage(RIGHT_PANEL_KEY, false),
  );
  const [problemsOpen, setProblemsOpen] = useState<boolean>(false);
  const [quickOpenVisible, setQuickOpenVisible] = useState<boolean>(false);
  const [createEntryRequest, setCreateEntryRequest] = useState<CreateEntryRequest | null>(null);

  // Tabs & active view state
  const [tabs, setTabs] = useState<EditorTabItem[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [sceneViewMode, setSceneViewMode] = useState<EditorSubView>("prose");
  const [entityViewMode, setEntityViewMode] = useState<EditorSubView>("form");

  // Phase 3 state
  const [participants, setParticipants] = useState<ParticipantConfig[]>(DEFAULT_PARTICIPANTS);
  const [isGitRepo, setIsGitRepo] = useState<boolean>(false);
  const [gitUnavailableReason, setGitUnavailableReason] = useState<string>("");
  const [diffs, setDiffs] = useState<EntityDiffSummary[]>([]);
  const [loadingDiffs, setLoadingDiffs] = useState<boolean>(false);
  const [lastDeliveries, setLastDeliveries] = useState<WebhookDeliveryResult[]>([]);
  const [lastSummaryNote, setLastSummaryNote] = useState<string>("");

  // Phase 4 state
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null);
  const [noteDraftTarget, setNoteDraftTarget] = useState<NoteDraftTarget | null>(null);

  const diskRefresh = useDiskRefresh({
    state: { files, savedFiles, dirtyPaths, folderHandle },
    setFiles,
    setSavedFiles,
    setDirtyPaths,
    setStatusMessage,
  });

  const [lastFolder, setLastFolder] = useState<LastFolder | null>(null);
  const folderOpenedRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const resizingRef = useRef<boolean>(false);
  const rightResizingRef = useRef<boolean>(false);
  const rightPaneRef = useRef<HTMLElement>(null);
  const isDesktop = isTauriRuntime();

  useEffect(() => {
    void loadParticipants().then((loaded) => {
      setParticipants(loaded);
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(sidebarCollapsed));
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // ignore
    }
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      localStorage.setItem(RIGHT_PANEL_KEY, String(rightPanelOpen));
    } catch {
      // ignore
    }
  }, [rightPanelOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(RIGHT_PANEL_WIDTH_KEY, String(rightPanelWidth));
    } catch {
      // ignore
    }
  }, [rightPanelWidth]);

  // The shortcut listener is registered once, so it reads the latest undo/redo through a ref.
  const splitRef = useRef<HTMLDivElement | null>(null);
  const [splitNarrow, setSplitNarrow] = useState(false);
  const [splitFieldsOpen, setSplitFieldsOpen] = useState(false);

  // Split view collapses its fields column when the panel itself (not the window) is narrow.
  useEffect(() => {
    const element = splitRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSplitNarrow(entry.contentRect.width < 720);
    });
    observer.observe(element);
    return () => observer.disconnect();
  });

  const undoRedoRef = useRef({ undo: () => {}, redo: () => {} });

  // Global VS Code keyboard shortcuts: Ctrl+B (sidebar), Ctrl+P (quick open), Ctrl+J (problems)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const lower = e.key.toLowerCase();
      if (lower === "b") {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
      } else if (lower === "p") {
        e.preventDefault();
        setQuickOpenVisible((prev) => !prev);
      } else if (lower === "j") {
        e.preventDefault();
        setProblemsOpen((prev) => !prev);
      } else if (lower === "z" || lower === "y") {
        const target = e.target as HTMLElement | null;
        // Leave native text undo alone inside inputs, textareas and contenteditable.
        if (target?.closest("input, textarea, [contenteditable=''], [contenteditable='true']")) return;
        e.preventDefault();
        if (lower === "y" || e.shiftKey) undoRedoRef.current.redo();
        else undoRedoRef.current.undo();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Sidebar resize drag handlers
  useEffect(() => {
    function handleMouseMove(e: MouseEvent) {
      if (resizingRef.current) {
        setSidebarWidth(Math.min(560, Math.max(200, e.clientX / currentZoomFactor() - 44)));
      }
      if (rightResizingRef.current && rightPaneRef.current) {
        const rightEdge = rightPaneRef.current.getBoundingClientRect().right;
        setRightPanelWidth(Math.min(640, Math.max(220, (rightEdge - e.clientX) / currentZoomFactor())));
      }
    }
    function handleMouseUp() {
      resizingRef.current = false;
      rightResizingRef.current = false;
      document.body.classList.remove("is-resizing-panel");
    }
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  const index: StoryIndex | null = useMemo(
    () => (files ? indexStoryFiles(files) : null),
    [files],
  );
  const previousNoteFilesRef = useRef<VirtualFile[] | null>(null);
  useEffect(() => {
    if (!files) {
      previousNoteFilesRef.current = null;
      return;
    }
    const previous = previousNoteFilesRef.current;
    previousNoteFilesRef.current = files;
    if (!previous) return;
    const updates = clearReadByForEditedNoteBodies(previous, files);
    if (updates.length === 0) return;
    previousNoteFilesRef.current = mergeVirtualFiles(files, updates);
    setFiles(previousNoteFilesRef.current);
    setDirtyPaths((prev) => new Set([...prev, ...updates.map((file) => file.path)]));
  }, [files]);

  const noteReadState = useExpandedReadNotes();
  const noteReadProps: NoteReadProps = {
    reader: author.trim() || "eric",
    expandedIds: noteReadState.expandedIds,
    onSetExpanded: noteReadState.setExpanded,
    onSetNoteRead: handleSetNoteRead,
  };

  const outline = useMemo(() => (index ? buildStoryOutline(index) : null), [index]);
  const issues = useMemo(() => (index ? validateStoryIndex(index) : []), [index]);

  const issueSummaryByKey = useMemo(() => summarizeEntityIssues(issues), [issues]);
  const errorCount = useMemo(
    () => issues.filter((i) => i.severity === "error").length,
    [issues],
  );
  const warningCount = useMemo(
    () => issues.filter((i) => i.severity === "warning").length,
    [issues],
  );

  const allEntities = useMemo(
    () => (index ? Array.from(index.entitiesByKey.values()) : []),
    [index],
  );

  const reviewsMap: ReviewsMap = useMemo(
    () => (index?.reviewsFile ? parseReviewsMap(index.reviewsFile.data) : {}),
    [index],
  );

  const entitySnapshots = useMemo(
    () => (index ? toReviewSnapshots(index) : []),
    [index],
  );



  const persistedPending: PendingChangesState = useMemo(() => {
    if (!files) return createEmptyPendingChanges();
    const pendingFile = files.find(
      (f) => f.path.replace(/\\/g, "/").replace(/^\/+/, "") === PENDING_FILE_PATH,
    );
    return pendingFile ? parsePendingChanges(pendingFile.content) : createEmptyPendingChanges();
  }, [files]);

  const deliveriesMap: ChangeSetDeliveriesMap = useMemo(() => {
    if (!files) return {};
    const deliveriesFile = files.find(
      (f) => f.path.replace(/\\/g, "/").replace(/^\/+/, "") === DELIVERIES_FILE_PATH,
    );
    return deliveriesFile ? parseChangeSetDeliveries(deliveriesFile.content) : {};
  }, [files]);

  const deletedChangeSetIds = useMemo(() => {
    const deliveriesFile = files?.find(
      (f) => f.path.replace(/\\/g, "/").replace(/^\/+/, "") === DELIVERIES_FILE_PATH,
    );
    return deliveriesFile ? parseDeletedChangeSetIds(deliveriesFile.content) : [];
  }, [files]);

  const changeSetLog = useMemo(
    () => (files ? parseChangeSetLogs(files, deliveriesMap) : []),
    [files, deliveriesMap],
  );
  const latestChangeSetId = changeSetLog[0]?.payload.id;
  const reviewerId = author.trim() || "eric";

  // Review as the current user: changes by others since the user last marked them reviewed.
  const unreviewed = useMemo(() => {
    const reviews = withSeededReviewer(reviewsMap, reviewerId);
    const changedSinceReview = findUnreviewedEntities(entitySnapshots, reviews, reviewerId);
    const pendingItems = mergePendingChanges(persistedPending, pending).items;
    return findUnreviewedByOthers(changedSinceReview, reviews, reviewerId, pendingItems, changeSetLog);
  }, [entitySnapshots, reviewsMap, reviewerId, persistedPending, pending, changeSetLog]);

  const unreviewedEntityIds = useMemo(
    () => new Set(unreviewed.map((u) => u.entity.id)),
    [unreviewed],
  );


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

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const selectedKey = activeTab?.kind === "entity" ? (activeTab.entityKey ?? null) : null;
  const selectedMarkdownPath =
    activeTab?.kind === "markdown" ? (activeTab.filePath ?? null) : null;

  const selectedEntity: StoryEntity | null =
    selectedKey && index ? (index.entitiesByKey.get(selectedKey) ?? null) : null;

  const selectedMarkdownFile: VirtualFile | null =
    selectedMarkdownPath && index ? (index.files.get(selectedMarkdownPath) ?? null) : null;

  const dirtyTabIds = useMemo(() => {
    const set = new Set<string>();
    if (!index) return set;
    for (const tab of tabs) {
      if (tab.kind === "entity" && tab.entityKey) {
        const entity = index.entitiesByKey.get(tab.entityKey);
        if (entity && dirtyPaths.has(entity.path)) set.add(tab.id);
      }
    }
    return set;
  }, [tabs, index, dirtyPaths]);


  // Tab management helpers
  const openEntityTab = useCallback(
    (entityKey: string, pin: boolean, sourceIndex?: StoryIndex | null) => {
      const idx = sourceIndex ?? index;
      const entity = idx?.entitiesByKey.get(entityKey);
      if (!entity) return;
      const tabId = `entity:${entityKey}`;

      setTabs((prev) => {
        const existing = prev.find((t) => t.id === tabId);
        if (existing) {
          if (pin && !existing.pinned) {
            return prev.map((t) => (t.id === tabId ? { ...t, pinned: true } : t));
          }
          return prev;
        }
        const nextTab: EditorTabItem = {
          id: tabId,
          kind: "entity",
          entityKey,
          filePath: entity.path,
          title: entity.title,
          pinned: pin,
        };
        if (!pin) {
          const previewIdx = prev.findIndex((t) => !t.pinned);
          if (previewIdx >= 0) {
            return prev.map((t, i) => (i === previewIdx ? nextTab : t));
          }
        }
        return [...prev, nextTab];
      });
      setActiveTabId(tabId);
    },
    [index],
  );

  const openMarkdownTab = useCallback((filePath: string, pin: boolean) => {
    const tabId = `md:${filePath}`;
    const title = filePath.split("/").pop() ?? filePath;
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === tabId);
      if (existing) {
        if (pin && !existing.pinned) {
          return prev.map((t) => (t.id === tabId ? { ...t, pinned: true } : t));
        }
        return prev;
      }
      const nextTab: EditorTabItem = {
        id: tabId,
        kind: "markdown",
        filePath,
        title,
        pinned: pin,
      };
      if (!pin) {
        const previewIdx = prev.findIndex((t) => !t.pinned);
        if (previewIdx >= 0) {
          return prev.map((t, i) => (i === previewIdx ? nextTab : t));
        }
      }
      return [...prev, nextTab];
    });
    setActiveTabId(tabId);
  }, []);

  const openBoardTab = useCallback(() => {
    const tabId = "board:scenes";
    setTabs((prev) => {
      if (prev.some((t) => t.id === tabId)) return prev;
      return [...prev, { id: tabId, kind: "board", title: "Scene Board", pinned: true }];
    });
    setActiveTabId(tabId);
  }, []);

  const openChangeSetLogTab = useCallback(() => {
    const tabId = "changesets:history";
    setTabs((prev) => {
      if (prev.some((t) => t.id === tabId)) return prev;
      return [...prev, { id: tabId, kind: "changesets", title: "Change-Set History", pinned: true }];
    });
    setActiveTabId(tabId);
  }, []);

  const openReviewTab = useCallback(() => {
    const tabId = "review:unreviewed";
    setTabs((prev) => {
      if (prev.some((t) => t.id === tabId)) return prev;
      return [...prev, { id: tabId, kind: "review", title: "Review", pinned: true }];
    });
    setActiveTabId(tabId);
  }, []);

  const pinTab = useCallback((tabId: string) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, pinned: true } : t)));
  }, []);

  const closeTab = useCallback((tabId: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx < 0) return prev;
      const next = prev.filter((t) => t.id !== tabId);
      setActiveTabId((curr) => {
        if (curr !== tabId) return curr;
        if (next.length === 0) return null;
        return next[Math.min(idx, next.length - 1)].id;
      });
      return next;
    });
  }, []);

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
              baseline = getSnapshotBaseline(repoName, entity, cursorRevision);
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
    previousNoteFilesRef.current = null;
    if (!loaded) return;
    folderOpenedRef.current = true;
    setLastFolder(null);
    setLoadError(null);
    setStatusMessage(null);
    setRawParseError(null);
    setRepoName(loaded.name);
    setFolderHandle(loaded.handle);
    diskRefresh.resetBaseline(loaded.stamps);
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
    if (first) {
      const tabId = `entity:${first.key}`;
      setTabs([
        {
          id: tabId,
          kind: "entity",
          entityKey: first.key,
          filePath: first.path,
          title: first.title,
          pinned: false,
        },
      ]);
      setActiveTabId(tabId);
    } else {
      setTabs([]);
      setActiveTabId(null);
    }

    if (loaded.handle.mode === "tauri") {
      void checkGitRepo(loaded.handle.rootPath).then((check) => {
        setIsGitRepo(check.ok);
        setGitUnavailableReason(check.reason);
      });
    } else {
      setIsGitRepo(false);
    }
  }

  function applyOpenedFolder(loaded: LoadedFolder | null) {
    applyLoadedFolder(loaded);
    if (loaded) void rememberLastFolder(loaded);
  }

  // Reopen the last folder: automatically when access is already granted (or in Tauri),
  // otherwise offer a one-click button because browsers only prompt during a user gesture.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const last = await readLastFolder();
      if (!last || cancelled || folderOpenedRef.current) return;
      try {
        if (last.mode === "tauri" || (await hasFolderPermission(last.dirHandle))) {
          const loaded = await loadLastFolder(last);
          if (!cancelled && !folderOpenedRef.current) applyLoadedFolder(loaded);
          return;
        }
      } catch (err) {
        if (!cancelled) setLoadError("Could not reopen " + last.name + ": " + (err instanceof Error ? err.message : String(err)));
      }
      if (!cancelled && !folderOpenedRef.current) setLastFolder(last);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleReopenLastFolder() {
    if (!lastFolder) return;
    setLoadError(null);
    try {
      if (lastFolder.mode === "browser" && !(await requestFolderPermission(lastFolder.dirHandle))) {
        setLoadError("Access to " + lastFolder.name + " was not granted.");
        return;
      }
      applyLoadedFolder(await loadLastFolder(lastFolder));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleForgetLastFolder() {
    void forgetLastFolder();
    setLastFolder(null);
  }

  async function handleOpenFolder() {
    setLoadError(null);
    try {
      if (isTauriRuntime()) {
        applyOpenedFolder(await openFolderViaTauri());
        return;
      }
      if ("showDirectoryPicker" in window) {
        applyOpenedFolder(await openFolderViaBrowserPicker());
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
      openEntityTab(direct.key, false);
      return;
    }
    const ownerKey = index.subEntityOwners.get(baseId);
    if (ownerKey && index.entitiesByKey.has(ownerKey)) {
      openEntityTab(ownerKey, false);
    }
  }

  function handleSelectIssue(issue: ValidationIssue) {
    if (!index) return;
    if (issue.entityKey && index.entitiesByKey.has(issue.entityKey)) {
      openEntityTab(issue.entityKey, false);
      return;
    }
    const byPath = index.entitiesByPath.get(issue.entityPath);
    if (byPath) {
      openEntityTab(byPath.key, false);
    }
  }

  function handleCreateStubSheet(targetId: string, name?: string) {
    if (!files || !index) return;
    const effectiveAuthor = author.trim() || "eric";
    const duplicate = findDuplicateEntry(targetId, index, files);
    if (duplicate) {
      setStatusMessage(duplicate);
      return;
    }
    const built = buildStubSheet(targetId, effectiveAuthor, name ? { fields: { name } } : undefined);
    if (!built) return;
    const stubFile = built.file;

    pushSnapshot(files, dirtyPaths, pending);
    const nextFiles = mergeVirtualFiles(files, [stubFile]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(stubFile.path);
    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(
      recordCreatedSheet(pending, {
        entityId: String(built.data.id ?? targetId),
        filePath: stubFile.path,
        name: String(built.data.name ?? targetId),
        author: effectiveAuthor,
      }),
    );
    setStatusMessage(`Created stub sheet ${stubFile.path}`);

    const nextIndex = indexStoryFiles(nextFiles);
    const created = nextIndex.entitiesById.get(targetId);
    if (created) {
      openEntityTab(created.key, true, nextIndex);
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
      if (activeTabId) pinTab(activeTabId);
    },
    [files, index, selectedEntity, author, dirtyPaths, pending, activeTabId, pinTab],
  );


  const artActions = useArtGallery({
    state: { files, dirtyPaths, pending, folderHandle, repoName, author },
    pushSnapshot,
    applyResult: (result) => {
      setFiles(result.files);
      setDirtyPaths(new Set(result.dirtyPaths));
      setPending(result.pending);
      if (activeTabId) pinTab(activeTabId);
    },
    setStatusMessage,
  });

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
    if (activeTabId) pinTab(activeTabId);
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
  undoRedoRef.current = { undo: handleUndo, redo: handleRedo };

  function handleDiscardAll() {
    setFiles(savedFiles);
    setDirtyPaths(new Set());
    setPending(createEmptyPendingChanges());
    setUndoStack([]);
    setRedoStack([]);
    setRawParseError(null);
    setStatusMessage("Discarded unsaved changes.");
  }

  function showSaveStateBriefly(state: "saved" | "error") {
    setSaveState(state);
    if (saveStateTimerRef.current !== null) window.clearTimeout(saveStateTimerRef.current);
    saveStateTimerRef.current = window.setTimeout(() => setSaveState("idle"), 1500);
  }

  async function handleSave() {
    if (!files || !folderHandle || dirtyPaths.size === 0 || hasParseError || saveState === "saving") return;
    setSaveState("saving");
    try {
      const overwrites = await diskRefresh.findSaveOverwrites(dirtyPaths);
      if (overwrites.length > 0) {
        const proceed = window.confirm(
          "These files changed on disk since you loaded them:\n\n" +
            overwrites.join("\n") +
            "\n\nSaving will overwrite those changes (for example replies agents added to a note). Overwrite anyway?",
        );
        if (!proceed) {
          setSaveState("idle");
          setStatusMessage("Save cancelled. Your edits are kept; use Reload from disk to see the disk version.");
          void diskRefresh.refreshFromDisk(true);
          return;
        }
      }
      diskRefresh.noteWriteStarted();
      const filesToWrite = files.filter((f) => dirtyPaths.has(f.path));
      let nextFiles = files;

      const hasPendingChanges = pending.items.length > 0 || pending.reviewFlags.length > 0;
      if (hasPendingChanges) {
        // Re-read pending.json so entries agents appended since the last poll are kept.
        const diskPendingRaw = await diskRefresh.readDiskFile(PENDING_FILE_PATH);
        const diskPending = diskPendingRaw !== null ? parsePendingChanges(diskPendingRaw) : persistedPending;
        const mergedPending = mergePendingChanges(diskPending, pending);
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
      await diskRefresh.noteFilesWritten(filesToWrite.map((f) => f.path));
      setStatusMessage(`Saved ${filesToWrite.length} file(s).`);
      setLoadError(null);
      showSaveStateBriefly("saved");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      showSaveStateBriefly("error");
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
    // Replying means the reader has seen the note; fold read_by into the same write.
    const replyFile = markNoteRead(res.note, effectiveAuthor)?.file ?? res.file;
    const nextFiles = mergeVirtualFiles(files, [replyFile]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(replyFile.path);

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

  function handleEditNote(note: NoteEntity, body: string) {
    if (!files) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = editNoteBody(note, { author: effectiveAuthor, body });
    if (res.note === note) return;
    const nextFiles = mergeVirtualFiles(files, [res.file]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(res.file.path);

    const nextPending = recordNoteActivity(pending, {
      noteId: note.id,
      filePath: res.file.path,
      action: "edit",
      before: { body: note.body.trim() },
      after: { body: res.note.body.trim() },
      author: effectiveAuthor,
      summary: "edited note",
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    setFocusedNoteId(note.id);
    setStatusMessage(`Edited ${note.id}.`);
  }

  function handleSetNoteStatus(
    note: NoteEntity,
    status: NoteStatus,
    resolvedByChangeSet?: string,
  ) {
    if (!files) return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const res = setNoteStatus(note, status, {
      resolvedByChangeSet,
      // Resolving a suggestion without accepting it counts as a rejection.
      resolution: note.kind === "suggestion" && status === "resolved" ? "rejected" : undefined,
      resolvedBy: status === "open" ? undefined : effectiveAuthor,
    });
    const statusFile =
      status === "resolved" ? (markNoteRead(res.note, effectiveAuthor)?.file ?? res.file) : res.file;
    const nextFiles = mergeVirtualFiles(files, [statusFile]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(statusFile.path);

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
    if (status === "resolved") noteReadState.setExpanded(note.id, false);
    setStatusMessage(`Marked ${note.id} as ${status}.`);
  }

  function handleAcceptSuggestion(note: NoteEntity) {
    if (!files || !index) return;
    const current = index.notes.find((n) => n.id === note.id) ?? note;
    if (current.kind !== "suggestion" || current.status !== "open") return;
    const state = evaluateSuggestion(current, index);
    if (!state.target || state.match.status === "stale") {
      setStatusMessage("Suggestion " + current.id + " is stale and was not applied.");
      return;
    }
    const effectiveAuthor = author.trim() || "eric";
    const { target } = state;
    const nextText = replaceRange(target.text, state.match.start, state.match.end, getSuggestionProposedText(current));
    const entity = target.entity;
    pushSnapshot(files, dirtyPaths, pending);

    const editRes =
      target.fieldPath !== "body"
        ? applyEntityEdit(entity, setSuggestionFieldValue(entity.data, target.fieldPath, nextText), { author: effectiveAuthor })
        : target.isExternalProse
          ? applyEntityEdit(entity, entity.data, { author: effectiveAuthor })
          : applyEntityEdit(entity, entity.data, {
              author: effectiveAuthor,
              nextBody: nextText.startsWith("\n") || nextText.length === 0 ? nextText : "\n" + nextText,
            });
    const written: VirtualFile[] = [editRes.file];
    if (target.isExternalProse) written.push({ path: target.filePath, content: nextText });

    const resolved = setNoteStatus(current, "resolved", { resolution: "accepted", resolvedBy: effectiveAuthor });
    written.push(markNoteRead(resolved.note, effectiveAuthor)?.file ?? resolved.file);
    const nextFiles = mergeVirtualFiles(files, written);
    const nextDirty = new Set(dirtyPaths);
    for (const file of written) nextDirty.add(file.path);

    let nextPending = recordEntityEdit(pending, {
      entityId: entity.id,
      filePath: target.filePath,
      beforeData: entity.data,
      afterData: editRes.nextData,
      ...(target.fieldPath === "body" ? { beforeBody: target.text, afterBody: nextText } : {}),
      baseRevision: editRes.baseRevision,
      newRevision: editRes.newRevision,
      author: effectiveAuthor,
      note: "suggested by " + current.author,
    });
    nextPending = recordNoteActivity(nextPending, {
      noteId: current.id,
      filePath: current.path,
      action: "resolve",
      before: { status: current.status },
      after: { status: "resolved", resolution: "accepted" },
      author: effectiveAuthor,
      summary: "accepted suggestion by " + current.author,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    noteReadState.setExpanded(current.id, false);
    setStatusMessage("Accepted " + current.id + " (suggested by " + current.author + ").");
  }

  function handleRejectSuggestion(note: NoteEntity, reply?: string) {
    if (!files || !index) return;
    const current = index.notes.find((n) => n.id === note.id) ?? note;
    if (current.status !== "open") return;
    const effectiveAuthor = author.trim() || "eric";
    pushSnapshot(files, dirtyPaths, pending);

    const replied = reply ? replyToNote(current, { author: effectiveAuthor, body: reply }) : null;
    const resolved = setNoteStatus(replied?.note ?? current, "resolved", {
      resolution: "rejected",
      resolvedBy: effectiveAuthor,
    });
    const nextFiles = mergeVirtualFiles(files, [markNoteRead(resolved.note, effectiveAuthor)?.file ?? resolved.file]);
    const nextDirty = new Set(dirtyPaths);
    nextDirty.add(resolved.file.path);

    let nextPending = pending;
    if (reply) {
      nextPending = recordNoteActivity(nextPending, {
        noteId: current.id,
        filePath: current.path,
        action: "reply",
        before: { reply_count: current.replies.length },
        after: { reply_count: current.replies.length + 1, latest_reply: reply },
        author: effectiveAuthor,
        summary: "replied to note",
      });
    }
    nextPending = recordNoteActivity(nextPending, {
      noteId: current.id,
      filePath: current.path,
      action: "resolve",
      before: { status: current.status },
      after: { status: "resolved", resolution: "rejected" },
      author: effectiveAuthor,
      summary: "rejected suggestion by " + current.author,
    });

    setFiles(nextFiles);
    setDirtyPaths(nextDirty);
    setPending(nextPending);
    noteReadState.setExpanded(current.id, false);
    setStatusMessage("Rejected " + current.id + ".");
  }

  function applyNoteFiles(updates: VirtualFile[], message: string) {
    if (!files || updates.length === 0) return;
    pushSnapshot(files, dirtyPaths, pending);
    setFiles(mergeVirtualFiles(files, updates));
    setDirtyPaths((prev) => new Set([...prev, ...updates.map((file) => file.path)]));
    setStatusMessage(message);
  }

  function handleSetNoteRead(note: NoteEntity, read: boolean) {
    const reader = author.trim() || "eric";
    const res = read ? markNoteRead(note, reader) : markNoteUnread(note, reader);
    if (res) applyNoteFiles([res.file], "Marked " + note.id + (read ? " read" : " unread") + " for " + reader + ".");
  }

  function handleMarkNotesRead(notes: NoteEntity[]) {
    const reader = author.trim() || "eric";
    const updates = notes.flatMap((note) => {
      const res = markNoteRead(note, reader);
      return res ? [res.file] : [];
    });
    applyNoteFiles(updates, "Marked " + updates.length + " note(s) read for " + reader + ".");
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
    setStatusMessage("Saved participant settings locally.");
  }

  async function handleMarkReviewed(entityIds: string[]) {
    const participantId = reviewerId;
    if (!files || !folderHandle || folderHandle.mode === "readonly") return;
    const idSet = new Set(entityIds);
    const targets = entitySnapshots.filter((e) => idSet.has(e.reviewKey ?? e.id));
    if (targets.length === 0) return;

    const nextReviews = markEntitiesReviewed(
      withSeededReviewer(reviewsMap, reviewerId),
      participantId,
      targets.map((t) => ({ id: t.id, reviewKey: t.reviewKey, revision: t.revision })),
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
      diskRefresh.noteWriteStarted();
      await writeFilesToFolder(folderHandle, [reviewsFile]);
      await diskRefresh.noteFilesWritten([reviewsFile.path]);
      captureEntitySnapshots(repoName, targets);
      const nextFiles = mergeVirtualFiles(files, [reviewsFile]);
      setFiles(nextFiles);
      setSavedFiles((prev) => mergeVirtualFiles(prev, [reviewsFile]));
      setStatusMessage(`Marked ${targets.length} item(s) reviewed.`);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  async function readDeliveriesFromDisk(): Promise<string | null> {
    return folderHandle && folderHandle.mode !== "readonly"
      ? diskRefresh.readDiskFile(DELIVERIES_FILE_PATH)
      : null;
  }

  async function persistDeliveryResults(changeSetId: string, results: WebhookDeliveryResult[]): Promise<VirtualFile> {
    const diskRaw = await readDeliveriesFromDisk();
    const baseMap = diskRaw !== null ? parseChangeSetDeliveries(diskRaw) : deliveriesMap;
    const nextMap = recordChangeSetDeliveries(baseMap, changeSetId, results);
    const deletedIds = diskRaw !== null ? parseDeletedChangeSetIds(diskRaw) : deletedChangeSetIds;
    return {
      path: DELIVERIES_FILE_PATH,
      content: serializeChangeSetDeliveries(nextMap, undefined, deletedIds),
    };
  }

  async function writeMetaFiles(metaFiles: VirtualFile[], deletedPaths: string[] = []) {
    if (!files) return;
    if (folderHandle && folderHandle.mode !== "readonly") {
      diskRefresh.noteWriteStarted();
      await writeFilesToFolder(folderHandle, metaFiles);
      for (const path of deletedPaths) await deleteFileFromFolder(folderHandle, path);
      await diskRefresh.noteFilesWritten([...metaFiles.map((f) => f.path), ...deletedPaths]);
    }
    const drop = new Set(deletedPaths);
    const apply = (prev: VirtualFile[]) =>
      mergeVirtualFiles(prev.filter((f) => !drop.has(f.path.replace(/\\/g, "/"))), metaFiles);
    setFiles((prev) => (prev ? apply(prev) : prev));
    setSavedFiles(apply);
  }

  async function handleClearPending() {
    if (!files || !folderHandle || folderHandle.mode === "readonly") return;
    const cleared: VirtualFile = {
      path: PENDING_FILE_PATH,
      content: serializePendingChanges(createEmptyPendingChanges()),
    };
    try {
      await writeMetaFiles([cleared]);
      setPending(createEmptyPendingChanges());
      setStatusMessage("Cleared pending changes without notifying.");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteChangeSet(entry: ChangeSetLogEntry) {
    if (!files || !folderHandle || folderHandle.mode === "readonly") return;
    const diskRaw = await readDeliveriesFromDisk();
    const baseMap = diskRaw !== null ? parseChangeSetDeliveries(diskRaw) : deliveriesMap;
    const baseDeleted = diskRaw !== null ? parseDeletedChangeSetIds(diskRaw) : deletedChangeSetIds;
    const forgotten = forgetChangeSetDeliveries(baseMap, baseDeleted, entry.payload.id);
    const deliveriesFile: VirtualFile = {
      path: DELIVERIES_FILE_PATH,
      content: serializeChangeSetDeliveries(forgotten.deliveries, undefined, forgotten.deletedIds),
    };
    try {
      await writeMetaFiles([deliveriesFile], [entry.filePath]);
      setStatusMessage(`Deleted change-set ${entry.payload.id}.`);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleNotifyUpdate(notifyIds: string[], summaryNote: string) {
    if (!files || !folderHandle) return;
    const effectiveAuthor = author.trim() || "eric";
    const diskPendingRaw =
      folderHandle.mode !== "readonly" ? await diskRefresh.readDiskFile(PENDING_FILE_PATH) : null;
    const diskPending = diskPendingRaw !== null ? parsePendingChanges(diskPendingRaw) : persistedPending;
    const combinedPending = mergePendingChanges(diskPending, pending);
    const existingIds = changeSetLog.map((e) => e.payload.id);
    const deletedIds = diskPendingRaw !== null || folderHandle.mode !== "readonly"
      ? parseDeletedChangeSetIds((await diskRefresh.readDiskFile(DELIVERIES_FILE_PATH)) ?? "")
      : [];
    const changeSetId = nextUnusedChangeSetId(existingIds, [...deletedIds, ...Object.keys(deliveriesMap)]);

    const payload = buildChangeSetFromPending(combinedPending, {
      id: changeSetId,
      repoSlug: repoName || "story-repo",
      author: effectiveAuthor,
      notify: notifyIds,
      summaryNote: summaryNote || undefined,
    });

    if (payload.changes.length === 0) {
      throw new Error("No pending edits, moves, or note changes to include in the change-set.");
    }

    const validationErrors = validateChangeSet(payload);
    if (validationErrors.length > 0) {
      throw new Error(
        `Change-set schema validation failed: ${validationErrors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
      );
    }

    const targetParticipants = participants.filter((p) => notifyIds.includes(p.id));
    const results: WebhookDeliveryResult[] = [];
    for (const participant of targetParticipants) {
      // Never send a recipient their own changes.
      const forRecipient = buildChangeSetFromPending(excludeAuthorItems(combinedPending, participant.id), {
        id: changeSetId,
        repoSlug: repoName || "story-repo",
        author: effectiveAuthor,
        notify: [participant.id],
        summaryNote: summaryNote || undefined,
        createdAt: payload.created_at,
      });
      if (forRecipient.changes.length === 0) {
        results.push({
          participantId: participant.id,
          participantName: participant.name,
          webhookUrl: participant.webhookUrl,
          status: "skipped",
          error: NOTHING_TO_SEND,
          sentAt: new Date().toISOString(),
        });
        continue;
      }
      results.push(...(await sendChangeSetWebhooks({ ...forRecipient, notify: notifyIds }, [participant])));
    }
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
    const deliveriesFile = await persistDeliveryResults(payload.id, results);

    const metaFiles = [logFile, clearedPendingFile, deliveriesFile];
    if (folderHandle.mode !== "readonly") {
      diskRefresh.noteWriteStarted();
      await writeFilesToFolder(folderHandle, metaFiles);
      await diskRefresh.noteFilesWritten(metaFiles.map((f) => f.path));
    }

    const nextFiles = mergeVirtualFiles(files, metaFiles);
    setFiles(nextFiles);
    setSavedFiles((prev) => mergeVirtualFiles(prev, metaFiles));
    setPending(createEmptyPendingChanges());
    setStatusMessage(`Logged change-set ${payload.id}.`);
  }

  async function handleResendChangeSet(entry: ChangeSetLogEntry, notifyIds: string[]) {
    if (!files) return;
    const targetParticipants = participants.filter((p) => notifyIds.includes(p.id));
    const results: WebhookDeliveryResult[] = [];
    for (const participant of targetParticipants) {
      const changes = excludeAuthorItems(
        { items: entry.payload.changes, reviewFlags: [] },
        participant.id,
      ).items;
      if (changes.length === 0) continue;
      results.push(...(await sendChangeSetWebhooks({ ...entry.payload, changes }, [participant])));
    }
    setLastDeliveries(results);

    const deliveriesFile = await persistDeliveryResults(entry.payload.id, results);
    if (folderHandle && folderHandle.mode !== "readonly") {
      diskRefresh.noteWriteStarted();
      await writeFilesToFolder(folderHandle, [deliveriesFile]);
      await diskRefresh.noteFilesWritten([deliveriesFile.path]);
    }
    const nextFiles = mergeVirtualFiles(files, [deliveriesFile]);
    setFiles(nextFiles);
    setSavedFiles((prev) => mergeVirtualFiles(prev, [deliveriesFile]));

    const failedCount = results.filter((r) => r.status === "failed").length;
    setStatusMessage(
      failedCount === 0
        ? `Delivered change-set ${entry.payload.id}.`
        : `Resent change-set ${entry.payload.id} (${failedCount} failed).`,
    );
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
  const canRefreshFromDisk = canWriteRepo;

  const canSave = canWriteRepo && dirtyPaths.size > 0 && !hasParseError;
  const pendingMoveCount =
    persistedPending.items.filter((i) => i.op === "move").length +
    pending.items.filter((i) => i.op === "move").length;
  const pendingNoteCount =
    persistedPending.items.filter(isNoteChangeItem).length +
    pending.items.filter(isNoteChangeItem).length;
  const changesBadgeCount = unreviewed.length + pendingMoveCount + pendingNoteCount;

  function handleSelectActivityView(view: SidebarView) {
    if (!sidebarCollapsed && sidebarView === view) {
      setSidebarCollapsed(true);
    } else {
      setSidebarView(view);
      setSidebarCollapsed(false);
    }
  }

  const selectedEntityNotes: NoteEntity[] = selectedEntity
    ? (index?.notesByEntityId.get(selectedEntity.id) ?? [])
    : [];
  const selectedOpenNotesCount = selectedEntityNotes.filter((n) => n.status === "open").length;
  const isScene = selectedEntity?.kind === "scene";
  const currentViewMode = isScene ? sceneViewMode : entityViewMode;

  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="titlebar-left">
          <button
            type="button"
            className="icon-btn"
            title="Toggle Sidebar (Ctrl+B)"
            aria-label="Toggle Sidebar"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
          >
            ☰
          </button>
          <span className="topbar-title">Storyboard Editor</span>
          <button type="button" className="btn btn-xs btn-ghost" onClick={handleOpenFolder}>
            Open Folder
          </button>
          {index && canRefreshFromDisk && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => void diskRefresh.refreshFromDisk(true)}
              title="Reload changes made on disk by agents or other apps"
            >
              Reload from disk
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            style={{ display: "none" }}
            multiple
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={async (e) => {
              if (e.target.files) {
                applyOpenedFolder(await loadFolderFromFileList(e.target.files));
              }
            }}
          />
        </div>

        {index && (
          <button
            type="button"
            className="quick-open-trigger"
            onClick={() => setQuickOpenVisible(true)}
            title="Quick Open entity (Ctrl+P)"
          >
            <span>⌕ Search entities...</span>
            <kbd className="kbd">Ctrl+P</kbd>
          </button>
        )}

        <div className="titlebar-right">
          {index && (
            <>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={openBoardTab}
                title="Open Scene Board"
              >
                Board
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title="Undo"
                aria-label="Undo"
              >
                ↶
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title="Redo"
                aria-label="Redo"
              >
                ↷
              </button>
              <button
                type="button"
                className={`btn btn-primary btn-xs${saveState === "saving" ? " btn-saving" : ""}`}
                disabled={!canSave || saveState === "saving"}
                onClick={handleSave}
                title={
                  hasParseError
                    ? "Fix YAML/JSON parse errors before saving"
                    : !canWriteRepo
                      ? "Read-only fallback mode"
                      : "Save changed files to disk"
                }
              >
                {saveState === "saving"
                  ? "Saving…"
                  : saveState === "saved"
                    ? "Saved"
                    : saveState === "error"
                      ? "Save failed"
                      : `Save${dirtyPaths.size > 0 ? ` (${dirtyPaths.size})` : ""}`}
              </button>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => {
                  setSidebarView("changes");
                  setSidebarCollapsed(false);
                }}
                title="Open Changes & Notify Update"
              >
                Notify{changesBadgeCount > 0 ? ` (${changesBadgeCount})` : ""}
              </button>
              <button
                type="button"
                className={`btn btn-xs btn-ghost ${rightPanelOpen ? "btn-active" : ""}`}
                onClick={() => setRightPanelOpen((prev) => !prev)}
                title="Toggle References & Notes panel"
              >
                Refs{selectedOpenNotesCount > 0 ? ` (${selectedOpenNotesCount})` : ""}
              </button>
            </>
          )}
        </div>
      </header>

      {loadError && <div className="error-banner">{loadError}</div>}
      {statusMessage && <div className="status-toast">{statusMessage}</div>}
      {diskRefresh.showConflictBanner && (
        <div className="disk-conflict-banner" role="alert">
          <span>{conflictMessage(diskRefresh.conflicts.size)}</span>
          <span className="disk-conflict-paths" title={Array.from(diskRefresh.conflicts).join("\n")}>
            {Array.from(diskRefresh.conflicts).join(", ")}
          </span>
          <button type="button" className="btn btn-xs" onClick={() => void diskRefresh.reloadConflicts()}>
            Reload from disk (discard my edits)
          </button>
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={diskRefresh.keepMine}
            title="Keep your unsaved edits. Save will warn before overwriting the disk version."
          >
            Keep mine
          </button>
        </div>
      )}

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
            {lastFolder && (
              <div className="welcome-reopen">
                <button type="button" className="btn" onClick={() => void handleReopenLastFolder()}>
                  Reopen {lastFolder.name}
                </button>
                <button type="button" className="btn btn-ghost" onClick={handleForgetLastFolder}>
                  Forget
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="workbench">
            <ActivityBar
              activeView={sidebarView}
              sidebarCollapsed={sidebarCollapsed}
              openNotesCount={totalOpenNotes}
              unreviewedCount={changesBadgeCount}
              onSelectView={handleSelectActivityView}
              onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
            />

            {!sidebarCollapsed && (
              <>
                <aside className="sidebar-pane" style={{ width: sidebarWidth }}>
                  {sidebarView === "explorer" && (
                    <ExplorerSidebar
                      outline={outline}
                      index={index}
                      selectedKey={selectedKey}
                      selectedMarkdownPath={selectedMarkdownPath}
                      issueSummaryByKey={issueSummaryByKey}
                      unreviewedEntityIds={unreviewedEntityIds}
                      onSelectEntity={(key, pin) => openEntityTab(key, pin)}
                      onSelectMarkdown={(path, pin) => openMarkdownTab(path, pin)}
                      onOpenBoard={openBoardTab}
                      onReorderBook={handleReorderBook}
                      onMoveChapter={handleMoveChapter}
                      onCreateEntry={setCreateEntryRequest}
                      onSelectArtAsset={handleNavigateId}
                    />
                  )}
                  {sidebarView === "search" && (
                    <SearchSidebar
                      entities={allEntities}
                      selectedKey={selectedKey}
                      onSelectEntity={(key, pin) => openEntityTab(key, pin)}
                    />
                  )}
                  {sidebarView === "notes" && (
                    <div className="sidebar-view">
                      <div className="sidebar-header">
                        <span>NOTES</span>
                        <span className="sidebar-count">{totalOpenNotes} open</span>
                      </div>
                      <div className="pane-scroll">
                        <NotesInbox
                          index={index}
                          author={author}
                          resolutions={noteResolutions}
                          latestChangeSetId={latestChangeSetId}
                          onNavigateEntity={(entityId, noteId) => {
                            handleNavigateId(entityId);
                            setFocusedNoteId(noteId ?? null);
                            setRightPanelOpen(true);
                          }}
                          onReplyNote={handleReplyNote}
                          onEditNote={handleEditNote}
                          onSetNoteStatus={handleSetNoteStatus}
                          onUpdateAnchorPath={handleUpdateAnchorPath}
                          onAcceptSuggestion={handleAcceptSuggestion}
                          onRejectSuggestion={handleRejectSuggestion}
                          read={noteReadProps}
                          onMarkNotesRead={handleMarkNotesRead}
                        />
                      </div>
                    </div>
                  )}
                  {sidebarView === "changes" && (
                    <div className="sidebar-view">
                      <div className="sidebar-header">
                        <span>CHANGES &amp; NOTIFY</span>
                        <span className="sidebar-count">{changesBadgeCount}</span>
                      </div>
                      <div className="pane-scroll">
                        <ChangesPanel
                          participants={participants}
                          gitUnavailableReason={gitUnavailableReason}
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
                          onNotifyUpdate={handleNotifyUpdate}
                          onResendChangeSet={handleResendChangeSet}
                          onClearPending={handleClearPending}
                          onDeleteChangeSet={handleDeleteChangeSet}
                          onOpenChangeSetLog={openChangeSetLogTab}
                          onCommit={handleCommit}
                          onOpenParticipants={() => setSidebarView("settings")}
                          onOpenReview={openReviewTab}
                        />
                      </div>
                    </div>
                  )}
                  {sidebarView === "settings" && (
                    <SettingsSidebar
                      author={author}
                      onChangeAuthor={setAuthor}
                      participants={participants}
                      isDesktop={isDesktop}
                      onSaveParticipants={handleSaveParticipants}
                      ttsSettings={ttsSettings}
                      onChangeTtsSettings={handleChangeTtsSettings}
                      castCharIds={collectCastCharIds(index)}
                      textSize={textSize}
                      onChangeTextSize={changeTextSize}
                    />
                  )}
                </aside>
                <div
                  className="sidebar-resizer"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize sidebar"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    resizingRef.current = true;
                    document.body.classList.add("is-resizing-panel");
                  }}
                />
              </>
            )}

            <div className="editor-column">
              <div className="editor-row">
                <main className="editor-main">
                  <EditorTabs
                    tabs={tabs}
                    activeTabId={activeTabId}
                    dirtyTabIds={dirtyTabIds}
                    onSelectTab={setActiveTabId}
                    onPinTab={pinTab}
                    onCloseTab={closeTab}
                  />

                  {activeTab?.kind === "changesets" ? (
                    <div className="editor-content changeset-history-tab">
                      <h2>Change-Set History ({changeSetLog.length})</h2>
                      <ChangeSetLogList
                        entries={changeSetLog}
                        participants={participants}
                        fallbackNotifyIds={participants.filter((p) => p.enabled).map((p) => p.id)}
                        canDelete={canWriteRepo}
                        emptyText="No sent change-sets logged yet."
                        onResendChangeSet={handleResendChangeSet}
                        onDeleteChangeSet={handleDeleteChangeSet}
                      />
                    </div>
                  ) : activeTab?.kind === "review" ? (
                    <div className="editor-content">
                      <ReviewTab
                        reviewerId={reviewerId}
                        diffs={diffs}
                        loadingDiffs={loadingDiffs}
                        canWriteRepo={canWriteRepo}
                        onSelectEntityId={handleNavigateId}
                        onMarkReviewed={handleMarkReviewed}
                      />
                    </div>
                  ) : activeTab?.kind === "board" ? (
                    <div className="editor-content">
                      <SceneBoard
                        outline={outline}
                        index={index}
                        selectedKey={selectedKey}
                        onSelectEntity={(key) => openEntityTab(key, false)}
                        onMoveScene={handleMoveScene}
                      />
                    </div>
                  ) : activeTab?.kind === "markdown" && selectedMarkdownFile ? (
                    <div className="editor-content">
                      <div className="editor-subbar">
                        <span className="editor-subbar-title">{selectedMarkdownFile.path}</span>
                        <span className="pill">markdown (read-only)</span>
                      </div>
                      <pre className="markdown-preview">{selectedMarkdownFile.content}</pre>
                    </div>
                  ) : selectedEntity ? (
                    <div className="editor-content">
                      <div className="editor-subbar">
                        <div className="editor-subbar-meta">
                          <strong className="editor-subbar-title">{selectedEntity.title}</strong>
                          <span className="pill">{selectedEntity.kind}</span>
                          {selectedEntity.id && (
                            <span className="pill pill-id">{selectedEntity.id}</span>
                          )}
                          {unreviewedEntityIds.has(selectedEntity.id) && (
                            <span
                              className="indicator-dot"
                              title={`Changed by others since you last reviewed`}
                            />
                          )}
                        </div>
                        <div className="view-pills">
                          {isScene ? (
                            <>
                              <button
                                type="button"
                                className={`view-pill ${currentViewMode === "prose" ? "active" : ""}`}
                                onClick={() => setSceneViewMode("prose")}
                              >
                                Prose
                              </button>
                              <button
                                type="button"
                                className={`view-pill ${currentViewMode === "form" ? "active" : ""}`}
                                onClick={() => setSceneViewMode("form")}
                              >
                                Fields
                              </button>
                              <button
                                type="button"
                                className={`view-pill ${currentViewMode === "split" ? "active" : ""}`}
                                onClick={() => setSceneViewMode("split")}
                              >
                                Split
                              </button>
                              <button
                                type="button"
                                className={`view-pill ${currentViewMode === "raw" ? "active" : ""}`}
                                onClick={() => setSceneViewMode("raw")}
                              >
                                Raw
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className={`view-pill ${currentViewMode === "form" ? "active" : ""}`}
                                onClick={() => setEntityViewMode("form")}
                              >
                                Fields
                              </button>
                              {!selectedEntity.isJson && (
                                <button
                                  type="button"
                                  className={`view-pill ${currentViewMode === "prose" ? "active" : ""}`}
                                  onClick={() => setEntityViewMode("prose")}
                                >
                                  Body
                                </button>
                              )}
                              <button
                                type="button"
                                className={`view-pill ${currentViewMode === "raw" ? "active" : ""}`}
                                onClick={() => setEntityViewMode("raw")}
                              >
                                Raw
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {isScene && currentViewMode === "split" && (
                        <div
                          className={
                            "scene-split" +
                            (splitNarrow ? " scene-split-narrow" : "") +
                            (splitNarrow && splitFieldsOpen ? " scene-split-fields-open" : "")
                          }
                          ref={splitRef}
                        >
                          {splitNarrow && (
                            <button
                              type="button"
                              className="scene-split-fields-toggle"
                              aria-expanded={splitFieldsOpen}
                              onClick={() => setSplitFieldsOpen((prev) => !prev)}
                            >
                              {splitFieldsOpen ? "Hide fields" : "Show fields"}
                            </button>
                          )}
                          <div className="scene-split-prose">
                            <ProsePane
                              entity={selectedEntity}
                              index={index}
                              proseNotes={selectedEntityNotes.filter((n) =>
                                n.anchors.some(
                                  (a) => a.entity_id === selectedEntity.id && a.field_path === "body",
                                ),
                              )}
                              resolutions={noteResolutions}
                              ttsSettings={ttsSettings}
                              onChangeTtsSettings={handleChangeTtsSettings}
                              onNavigateId={handleNavigateId}
                              onChangeSceneProse={handleSceneProseChange}
                              onChangeEntityBody={(nextBody) =>
                                handleEntityEdit(selectedEntity.data, nextBody)
                              }
                              onAddProseNote={(quote) => {
                                setNoteDraftTarget({
                                  entityId: selectedEntity.id,
                                  fieldPath: "body",
                                  quote,
                                });
                                setRightPanelOpen(true);
                              }}
                              onSelectNote={(noteId) => {
                                setFocusedNoteId(noteId);
                                setRightPanelOpen(true);
                              }}
                              onAcceptSuggestion={handleAcceptSuggestion}
                              onRejectSuggestion={handleRejectSuggestion}
                            />
                          </div>
                          <div className="scene-split-form">
                            <EntityForm
                              entity={selectedEntity}
                              index={index}
                              issues={issues}
                              entityNotes={selectedEntityNotes}
                              onNavigateId={handleNavigateId}
                              onChangeData={(nextData) => handleEntityEdit(nextData)}
                          artActions={artActions}
                              onAddFieldNote={(fieldPath) => {
                                setNoteDraftTarget({ entityId: selectedEntity.id, fieldPath });
                                setRightPanelOpen(true);
                              }}
                              onSelectNote={(noteId) => {
                                setFocusedNoteId(noteId);
                                setRightPanelOpen(true);
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {currentViewMode === "prose" && (
                        <ProsePane
                          entity={selectedEntity}
                          index={index}
                          proseNotes={selectedEntityNotes.filter((n) =>
                            n.anchors.some(
                              (a) => a.entity_id === selectedEntity.id && a.field_path === "body",
                            ),
                          )}
                          resolutions={noteResolutions}
                          ttsSettings={ttsSettings}
                          onChangeTtsSettings={handleChangeTtsSettings}
                          onNavigateId={handleNavigateId}
                          onChangeSceneProse={handleSceneProseChange}
                          onChangeEntityBody={(nextBody) =>
                            handleEntityEdit(selectedEntity.data, nextBody)
                          }
                          onAddProseNote={(quote) => {
                            setNoteDraftTarget({
                              entityId: selectedEntity.id,
                              fieldPath: "body",
                              quote,
                            });
                            setRightPanelOpen(true);
                          }}
                          onSelectNote={(noteId) => {
                            setFocusedNoteId(noteId);
                            setRightPanelOpen(true);
                          }}
                          onAcceptSuggestion={handleAcceptSuggestion}
                          onRejectSuggestion={handleRejectSuggestion}
                        />
                      )}

                      {currentViewMode === "form" && (
                        <EntityForm
                          entity={selectedEntity}
                          index={index}
                          issues={issues}
                          entityNotes={selectedEntityNotes}
                          onNavigateId={handleNavigateId}
                          onChangeData={(nextData) => handleEntityEdit(nextData)}
                          artActions={artActions}
                          onAddFieldNote={(fieldPath) => {
                            setNoteDraftTarget({ entityId: selectedEntity.id, fieldPath });
                            setRightPanelOpen(true);
                          }}
                          onSelectNote={(noteId) => {
                            setFocusedNoteId(noteId);
                            setRightPanelOpen(true);
                          }}
                        />
                      )}

                      {currentViewMode === "raw" && (
                        <RawView
                          entity={selectedEntity}
                          onApplyRaw={(nextData, nextBody) => handleEntityEdit(nextData, nextBody)}
                          onParseErrorChange={setRawParseError}
                        />
                      )}
                    </div>
                  ) : (
                    <div className="empty-state">
                      Select an entity from the Explorer or press Ctrl+P to Quick Open.
                    </div>
                  )}
                </main>

                {rightPanelOpen && (
                  <>
                  <div
                    className="sidebar-resizer"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize References & Notes"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      rightResizingRef.current = true;
                      document.body.classList.add("is-resizing-panel");
                    }}
                  />
                  <aside className="right-pane" ref={rightPaneRef} style={{ width: rightPanelWidth }}>
                    <div className="sidebar-header">
                      <span>REFERENCES &amp; NOTES</span>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Hide References & Notes"
                        onClick={() => setRightPanelOpen(false)}
                      >
                        ×
                      </button>
                    </div>
                    {selectedEntity ? (
                      <ReferencesPanel
                        entity={selectedEntity}
                        index={index}
                        onSelectKey={(key) => openEntityTab(key, false)}
                        onNavigateId={handleNavigateId}
                        onCreateSheet={handleCreateStubSheet}
                      >
                        <NotesPanel
                          entity={selectedEntity}
                          notes={selectedEntityNotes}
                          index={index}
                          resolutions={noteResolutions}
                          author={author}
                          latestChangeSetId={latestChangeSetId}
                          focusedNoteId={focusedNoteId}
                          draftTarget={noteDraftTarget}
                          onClearDraftTarget={() => setNoteDraftTarget(null)}
                          onCreateNote={handleCreateNote}
                          onReplyNote={handleReplyNote}
                          onEditNote={handleEditNote}
                          onSetNoteStatus={handleSetNoteStatus}
                          onUpdateAnchorPath={handleUpdateAnchorPath}
                          onAcceptSuggestion={handleAcceptSuggestion}
                          onRejectSuggestion={handleRejectSuggestion}
                          read={noteReadProps}
                        />
                      </ReferencesPanel>
                    ) : (
                      <div className="empty-state">No entity selected.</div>
                    )}
                  </aside>
                  </>
                )}
              </div>

              {problemsOpen && (
                <ProblemsPanel
                  issues={issues}
                  onSelectIssue={handleSelectIssue}
                  onCreateSheet={handleCreateStubSheet}
                  onClose={() => setProblemsOpen(false)}
                />
              )}
            </div>
          </div>

          <StatusBar
            repoName={repoName || null}
            errorCount={errorCount}
            warningCount={warningCount}
            dirtyCount={dirtyPaths.size}
            conflictCount={diskRefresh.conflicts.size}
            problemsOpen={problemsOpen}
            sidebarCollapsed={sidebarCollapsed}
            rightPanelOpen={rightPanelOpen}
            activePath={selectedEntity?.path ?? selectedMarkdownFile?.path ?? null}
            activeKind={selectedEntity?.kind ?? (selectedMarkdownFile ? "markdown" : null)}
            onToggleProblems={() => setProblemsOpen((prev) => !prev)}
            onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
            onToggleRightPanel={() => setRightPanelOpen((prev) => !prev)}
            onOpenQuickOpen={() => setQuickOpenVisible(true)}
          />
        </>
      )}

      {createEntryRequest && index && files && (
        <CreateEntryDialog
          request={createEntryRequest}
          index={index}
          files={files}
          author={author.trim() || "eric"}
          onCreate={(targetId, name) => {
            setCreateEntryRequest(null);
            handleCreateStubSheet(targetId, name);
          }}
          onClose={() => setCreateEntryRequest(null)}
        />
      )}

      {quickOpenVisible && index && (
        <QuickOpenModal
          entities={allEntities}
          onSelectEntity={(key, pin) => openEntityTab(key, pin)}
          onClose={() => setQuickOpenVisible(false)}
        />
      )}
    </div>
  );
}
