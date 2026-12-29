import { useState } from "react";
import type { SceneMetadata } from "./sceneMetadata.js";
import "./prosePane.css";

const COLLAPSED_KEY = "storyboard-editor.scene-metadata-collapsed";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Storage unavailable: the toggle still works for this session.
  }
}

export function SceneMetadataCard({
  metadata,
  resolveLabel,
}: {
  metadata: SceneMetadata;
  resolveLabel?: (id: string) => string | undefined;
}) {
  const [collapsed, setCollapsed] = useState(readCollapsed);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      writeCollapsed(!prev);
      return !prev;
    });
  }

  const chips: [string, string | undefined][] = [
    ["POV", metadata.pov],
    ["Time", metadata.time],
    ["Location", metadata.location],
  ];
  const visibleChips = chips.filter((chip): chip is [string, string] => Boolean(chip[1]));

  return (
    <div className={`scene-meta-card ${collapsed ? "scene-meta-card-collapsed" : ""}`}>
      <button
        type="button"
        className="scene-meta-toggle"
        aria-expanded={!collapsed}
        onClick={toggleCollapsed}
        title={collapsed ? "Show scene metadata" : "Hide scene metadata"}
      >
        <span className="scene-meta-caret">{collapsed ? "▸" : "▾"}</span>
        <span className="scene-meta-title">{metadata.title ?? "Scene metadata"}</span>
        {metadata.status && collapsed && <span className="badge">{metadata.status}</span>}
      </button>
      {!collapsed && (
        <div className="scene-meta-body">
          {visibleChips.length > 0 && (
            <div className="scene-meta-chips">
              {visibleChips.map(([label, value]) => (
                <span key={label} className="chip" title={value}>
                  <span className="scene-meta-chip-label">{label}</span>
                  {resolveLabel?.(value) ?? value}
                </span>
              ))}
            </div>
          )}
          {metadata.status && (
            <div className="scene-meta-line">
              <span className="scene-meta-label">Status</span> {metadata.status}
            </div>
          )}
          {metadata.purpose && (
            <div className="scene-meta-line">
              <span className="scene-meta-label">Purpose</span> {metadata.purpose}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
