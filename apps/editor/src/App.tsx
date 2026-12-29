import { useMemo, useRef, useState } from "react";
import { parseEntityId } from "@storyboard-editor/schema";
import {
  buildStoryOutline,
  indexStoryFiles,
  validateStoryIndex,
  type StoryIndex,
  type ValidationIssue,
} from "@storyboard-editor/repo";
import {
  isTauriRuntime,
  loadFolderFromFileList,
  openFolderViaBrowserPicker,
  openFolderViaTauri,
  type LoadedFolder,
} from "./folderLoader.js";
import { OutlineTree } from "./features/outline-tree/OutlineTree.js";
import { EntityForm } from "./features/entity-form/EntityForm.js";
import { RawView } from "./features/raw-view/RawView.js";
import { ProsePane } from "./features/prose-pane/ProsePane.js";
import { ReferencesPanel } from "./features/references-panel/ReferencesPanel.js";
import { ValidationPanel } from "./features/validation-panel/ValidationPanel.js";

type DetailTab = "form" | "prose" | "raw";

export function App() {
  const [repoName, setRepoName] = useState<string>("");
  const [index, setIndex] = useState<StoryIndex | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>("form");
  const [loadError, setLoadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const outline = useMemo(() => (index ? buildStoryOutline(index) : null), [index]);
  const issues = useMemo(() => (index ? validateStoryIndex(index) : []), [index]);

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

  function applyLoadedFolder(loaded: LoadedFolder | null) {
    if (!loaded) return;
    setLoadError(null);
    const nextIndex = indexStoryFiles(loaded.files);
    setRepoName(loaded.name);
    setIndex(nextIndex);
    const first = nextIndex.entitiesByKey.values().next().value;
    setSelectedKey(first ? first.key : null);
    setActiveTab("form");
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
      return;
    }
    const ownerKey = index.subEntityOwners.get(baseId);
    if (ownerKey && index.entitiesByKey.has(ownerKey)) {
      setSelectedKey(ownerKey);
    }
  }

  function handleSelectIssue(issue: ValidationIssue) {
    if (!index) return;
    if (issue.entityKey && index.entitiesByKey.has(issue.entityKey)) {
      setSelectedKey(issue.entityKey);
      return;
    }
    const byPath = index.entitiesByPath.get(issue.entityPath);
    if (byPath) {
      setSelectedKey(byPath.key);
    }
  }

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
              e.target.value = "";
            }
          }}
        />
        {repoName && <span className="entity-path">{repoName}</span>}
        {loadError && <span className="badge badge-error">{loadError}</span>}
        {index && (
          <div className="topbar-meta">
            <span>{index.entitiesByKey.size} entities</span>
            <span>{index.notes.length} notes</span>
          </div>
        )}
      </header>

      {!index || !outline ? (
        <div className="empty-state" style={{ flex: 1 }}>
          <h3>Open a Story IP Repository</h3>
          <p>
            Select a local story folder to browse its outline, entity sheets, prose passages,
            cross-references, notes, and validation report.
          </p>
        </div>
      ) : (
        <>
          <div className="workspace">
            <aside className="pane">
              <div className="pane-header">Outline</div>
              <OutlineTree
                outline={outline}
                index={index}
                selectedKey={selectedKey}
                errorCountByKey={errorCountByKey}
                onSelect={setSelectedKey}
              />
            </aside>

            <main className="pane center-pane">
              {selectedEntity ? (
                <>
                  <div className="entity-banner">
                    <h2>{selectedEntity.title}</h2>
                    <span className="badge">{selectedEntity.kind}</span>
                    {selectedEntity.id && <span className="chip">{selectedEntity.id}</span>}
                    {selectedEntity.canonStatus && (
                      <span className="badge">{selectedEntity.canonStatus}</span>
                    )}
                    <span className="entity-path" style={{ marginLeft: "auto" }}>
                      {selectedEntity.path}
                    </span>
                  </div>
                  <div className="tabs">
                    <button
                      type="button"
                      className={`tab ${activeTab === "form" ? "active" : ""}`}
                      onClick={() => setActiveTab("form")}
                    >
                      Sheet
                    </button>
                    <button
                      type="button"
                      className={`tab ${activeTab === "prose" ? "active" : ""}`}
                      onClick={() => setActiveTab("prose")}
                    >
                      {selectedEntity.kind === "chapter" ? "Draft" : "Prose"}
                    </button>
                    <button
                      type="button"
                      className={`tab ${activeTab === "raw" ? "active" : ""}`}
                      onClick={() => setActiveTab("raw")}
                    >
                      Raw
                    </button>
                  </div>
                  {activeTab === "form" && (
                    <EntityForm
                      entity={selectedEntity}
                      index={index}
                      onNavigateId={handleNavigateId}
                    />
                  )}
                  {activeTab === "prose" && (
                    <ProsePane
                      entity={selectedEntity}
                      index={index}
                      onNavigateId={handleNavigateId}
                    />
                  )}
                  {activeTab === "raw" && <RawView entity={selectedEntity} />}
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
                  onNavigateId={handleNavigateId}
                  onSelectKey={setSelectedKey}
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
