export type SidebarView = "explorer" | "search" | "notes" | "changes" | "settings";

export interface ActivityBarProps {
  activeView: SidebarView;
  sidebarCollapsed: boolean;
  openNotesCount: number;
  unreviewedCount: number;
  onSelectView: (view: SidebarView) => void;
  onToggleCollapse: () => void;
}

const ITEMS: Array<{ id: SidebarView; label: string; icon: string }> = [
  { id: "explorer", label: "Explorer", icon: "▤" },
  { id: "search", label: "Search", icon: "⌕" },
  { id: "notes", label: "Notes", icon: "✎" },
  { id: "changes", label: "Changes & Notify", icon: "⇄" },
  { id: "settings", label: "Settings & Participants", icon: "⚙" },
];

export function ActivityBar({
  activeView,
  sidebarCollapsed,
  openNotesCount,
  unreviewedCount,
  onSelectView,
  onToggleCollapse,
}: ActivityBarProps) {
  return (
    <nav className="activity-bar" aria-label="Activity Bar">
      <div className="activity-bar-top">
        {ITEMS.map((item) => {
          const isActive = !sidebarCollapsed && activeView === item.id;
          const badge =
            item.id === "notes" && openNotesCount > 0
              ? openNotesCount
              : item.id === "changes" && unreviewedCount > 0
                ? unreviewedCount
                : 0;

          return (
            <button
              key={item.id}
              type="button"
              className={`activity-btn ${isActive ? "active" : ""}`}
              title={item.label}
              aria-label={item.label}
              aria-pressed={isActive}
              onClick={() => onSelectView(item.id)}
            >
              <span className="activity-icon" aria-hidden="true">
                {item.icon}
              </span>
              {badge > 0 && <span className="activity-badge">{badge > 99 ? "99+" : badge}</span>}
            </button>
          );
        })}
      </div>
      <div className="activity-bar-bottom">
        <button
          type="button"
          className="activity-btn"
          title={sidebarCollapsed ? "Show Sidebar (Ctrl+B)" : "Hide Sidebar (Ctrl+B)"}
          aria-label={sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar"}
          onClick={onToggleCollapse}
        >
          <span className="activity-icon" aria-hidden="true">
            {sidebarCollapsed ? "»" : "«"}
          </span>
        </button>
      </div>
    </nav>
  );
}
