export interface EditorTabItem {
  id: string;
  kind: "entity" | "board" | "markdown" | "review" | "changesets";
  entityKey?: string;
  filePath?: string;
  title: string;
  pinned: boolean;
}

export interface EditorTabsProps {
  tabs: EditorTabItem[];
  activeTabId: string | null;
  dirtyTabIds: Set<string>;
  onSelectTab: (tabId: string) => void;
  onPinTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

export function EditorTabs({
  tabs,
  activeTabId,
  dirtyTabIds,
  onSelectTab,
  onPinTab,
  onCloseTab,
}: EditorTabsProps) {
  if (tabs.length === 0) return null;

  return (
    <div className="editor-tabs" role="tablist" aria-label="Open editors">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const isDirty = dirtyTabIds.has(tab.id);
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            className={`editor-tab ${isActive ? "active" : ""} ${tab.pinned ? "pinned" : "preview"}`}
            title={tab.filePath ?? tab.title}
            onClick={() => onSelectTab(tab.id)}
            onDoubleClick={() => onPinTab(tab.id)}
          >
            <span className="editor-tab-title">{tab.title}</span>
            {isDirty && <span className="editor-tab-dirty" title="Unsaved changes" />}
            <button
              type="button"
              className="editor-tab-close"
              aria-label={`Close ${tab.title}`}
              title="Close tab"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab(tab.id);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
