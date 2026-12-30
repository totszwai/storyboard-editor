import { useMemo, useState } from "react";
import type { ValidationIssue } from "@storyboard-editor/repo";
import { groupProblems } from "./problemsModel.js";
import { NetworkLogPanel, useNetworkLog } from "../network-log/NetworkLogPanel.js";
import { countFailedRequests } from "../network-log/networkLog.js";

export interface ProblemsPanelProps {
  issues: ValidationIssue[];
  onSelectIssue: (issue: ValidationIssue) => void;
  onCreateSheet?: (targetId: string) => void;
  onClose: () => void;
}

type ProblemsTab = "all" | "missing" | "files" | "network";

export function ProblemsPanel({
  issues,
  onSelectIssue,
  onCreateSheet,
  onClose,
}: ProblemsPanelProps) {
  const [tab, setTab] = useState<ProblemsTab>("all");
  const [expandedTargets, setExpandedTargets] = useState<Set<string>>(() => new Set());
  const [expandedFiles, setExpandedFiles] = useState<Set<string>>(() => new Set());

  const grouped = useMemo(() => groupProblems(issues), [issues]);
  const failedRequests = countFailedRequests(useNetworkLog());
  const showNetwork = tab === "network";

  function toggleTarget(targetId: string) {
    setExpandedTargets((prev) => {
      const next = new Set(prev);
      if (next.has(targetId)) next.delete(targetId);
      else next.add(targetId);
      return next;
    });
  }

  function toggleFile(filePath: string) {
    setExpandedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  }

  const showMissing = tab === "all" || tab === "missing";
  const showFiles = tab === "all" || tab === "files";

  return (
    <section className="problems-panel" aria-label="Problems Panel">
      <div className="problems-header">
        <div className="problems-tabs">
          <button
            type="button"
            className={`problems-tab ${tab === "all" ? "active" : ""}`}
            onClick={() => setTab("all")}
          >
            Problems ({issues.length})
          </button>
          <button
            type="button"
            className={`problems-tab ${tab === "missing" ? "active" : ""}`}
            onClick={() => setTab("missing")}
          >
            Missing Sheets ({grouped.danglingGroups.length})
          </button>
          <button
            type="button"
            className={`problems-tab ${tab === "files" ? "active" : ""}`}
            onClick={() => setTab("files")}
          >
            By File ({grouped.fileGroups.length})
          </button>
          <button
            type="button"
            className={`problems-tab ${showNetwork ? "active" : ""}`}
            onClick={() => setTab("network")}
          >
            Network
            {failedRequests > 0 && <span className="network-tab-badge">{failedRequests}</span>}
          </button>
        </div>
        <div className="problems-header-right">
          <span className={`badge ${grouped.totalErrors > 0 ? "badge-error" : "badge-ok"}`}>
            ✕ {grouped.totalErrors}
          </span>
          {grouped.totalWarnings > 0 && (
            <span className="badge badge-warn">▲ {grouped.totalWarnings}</span>
          )}
          <button
            type="button"
            className="icon-btn"
            title="Close Problems panel (Ctrl+J)"
            aria-label="Close Problems panel"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      {showNetwork ? (
        <NetworkLogPanel />
      ) : (
      <div className="problems-list">
        {issues.length === 0 && (
          <div className="problems-empty">All schemas and graph checks passed.</div>
        )}

        {showMissing && grouped.danglingGroups.length > 0 && (
          <div className="problems-section">
            <div className="problems-section-title">
              Missing Sheets ({grouped.danglingGroups.length} targets)
            </div>
            {grouped.danglingGroups.map((group) => {
              const isOpen = expandedTargets.has(group.targetId);
              return (
                <div key={group.targetId} className="problem-group">
                  <div className="problem-group-row">
                    <button
                      type="button"
                      className="problem-group-toggle"
                      aria-expanded={isOpen}
                      onClick={() => toggleTarget(group.targetId)}
                    >
                      <span className="tree-caret">{isOpen ? "▾" : "▸"}</span>
                      <span className="indicator-err">✕</span>
                      <span className="problem-target-id">{group.targetId}</span>
                      <span className="problem-summary">
                        no sheet yet (referenced {group.count}×)
                      </span>
                    </button>
                    {group.canCreateSheet && onCreateSheet && (
                      <button
                        type="button"
                        className="btn-xs btn-ghost"
                        onClick={() => onCreateSheet(group.targetId)}
                      >
                        Create sheet
                      </button>
                    )}
                  </div>
                  {isOpen && (
                    <div className="problem-group-children">
                      {group.issues.map((issue) => (
                        <button
                          key={issue.id}
                          type="button"
                          className="problem-child-row"
                          onClick={() => onSelectIssue(issue)}
                        >
                          <span className="entity-path">{issue.entityPath}</span>
                          <span className="problem-field">{issue.fieldPath ?? ""}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {showFiles && issues.length > 0 && grouped.fileGroups.length === 0 && (
          <div className="problems-empty">No file or schema issues.</div>
        )}

        {showFiles && grouped.fileGroups.length > 0 && (
          <div className="problems-section">
            <div className="problems-section-title">
              File &amp; Schema Issues ({grouped.fileGroups.length} files)
            </div>
            {grouped.fileGroups.map((fileGroup) => {
              const isOpen = expandedFiles.has(fileGroup.entityPath);
              return (
                <div key={fileGroup.entityPath} className="problem-group">
                  <div className="problem-group-row">
                    <button
                      type="button"
                      className="problem-group-toggle"
                      aria-expanded={isOpen}
                      onClick={() => toggleFile(fileGroup.entityPath)}
                    >
                      <span className="tree-caret">{isOpen ? "▾" : "▸"}</span>
                      <span className="entity-path">{fileGroup.entityPath}</span>
                      <span className="section-count">{fileGroup.issues.length}</span>
                    </button>
                  </div>
                  {isOpen && (
                    <div className="problem-group-children">
                      {fileGroup.issues.map((issue) => (
                        <button
                          key={issue.id}
                          type="button"
                          className="problem-child-row"
                          onClick={() => onSelectIssue(issue)}
                        >
                          <span className={`badge ${issue.severity === "error" ? "badge-error" : "badge-warn"}`}>
                            {issue.source}
                          </span>
                          <span className="problem-msg">{issue.message}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}
    </section>
  );
}
