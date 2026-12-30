import { AppVersion } from "../app-version/AppVersion.js";

export interface StatusBarProps {
  repoName: string | null;
  errorCount: number;
  warningCount: number;
  dirtyCount: number;
  conflictCount?: number;
  problemsOpen: boolean;
  sidebarCollapsed: boolean;
  rightPanelOpen: boolean;
  activePath: string | null;
  activeKind: string | null;
  onToggleProblems: () => void;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onOpenQuickOpen: () => void;
}

export function StatusBar({
  repoName,
  errorCount,
  warningCount,
  dirtyCount,
  conflictCount = 0,
  problemsOpen,
  sidebarCollapsed,
  rightPanelOpen,
  activePath,
  activeKind,
  onToggleProblems,
  onToggleSidebar,
  onToggleRightPanel,
  onOpenQuickOpen,
}: StatusBarProps) {
  return (
    <footer className="status-bar" aria-label="Status Bar">
      <div className="status-bar-group">
        <button
          type="button"
          className={`status-item ${problemsOpen ? "active" : ""} ${errorCount > 0 ? "has-errors" : ""}`}
          onClick={onToggleProblems}
          title="Toggle Problems panel (Ctrl+J)"
        >
          <span className="status-err-icon" aria-hidden="true">✕</span>
          <span>{errorCount}</span>
          <span className="status-warn-icon" aria-hidden="true">▲</span>
          <span>{warningCount}</span>
        </button>
        {repoName && (
          <span className="status-item status-static" title={repoName}>
            {repoName}
          </span>
        )}
        {dirtyCount > 0 && (
          <span className="status-item status-dirty">
            {dirtyCount} unsaved
          </span>
        )}
        {conflictCount > 0 && (
          <span
            className="status-item status-conflict"
            title="These files changed on disk while you had unsaved edits to them"
          >
            ⚠ {conflictCount} changed on disk
          </span>
        )}
      </div>

      <div className="status-bar-group">
        {activeKind && (
          <span className="status-item status-static">{activeKind}</span>
        )}
        {activePath && (
          <span className="status-item status-static status-path" title={activePath}>
            {activePath}
          </span>
        )}
        <button
          type="button"
          className="status-item"
          onClick={onOpenQuickOpen}
          title="Quick Open (Ctrl+P)"
        >
          Ctrl+P
        </button>
        <button
          type="button"
          className="status-item"
          onClick={onToggleSidebar}
          title="Toggle Sidebar (Ctrl+B)"
        >
          {sidebarCollapsed ? "Sidebar: Off" : "Sidebar"}
        </button>
        <button
          type="button"
          className="status-item"
          onClick={onToggleRightPanel}
          title="Toggle References & Notes panel"
        >
          {rightPanelOpen ? "Refs: On" : "Refs: Off"}
        </button>
        <AppVersion />
      </div>
    </footer>
  );
}
