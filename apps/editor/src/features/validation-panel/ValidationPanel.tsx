import type { ValidationIssue } from "@storyboard-editor/repo";

export interface ValidationPanelProps {
  issues: ValidationIssue[];
  onSelectIssue: (issue: ValidationIssue) => void;
}

export function ValidationPanel({ issues, onSelectIssue }: ValidationPanelProps) {
  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.filter((i) => i.severity === "warning").length;

  return (
    <div className="validation-drawer">
      <div className="pane-header">
        <span>Validation</span>
        <div style={{ display: "flex", gap: 6 }}>
          <span className={`badge ${errorCount > 0 ? "badge-error" : "badge-ok"}`}>
            {errorCount} error{errorCount === 1 ? "" : "s"}
          </span>
          {warnCount > 0 && (
            <span className="badge badge-warn">
              {warnCount} warning{warnCount === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </div>
      <div className="validation-list">
        {issues.length === 0 ? (
          <div style={{ color: "var(--ok)", fontSize: 12, padding: "4px 2px" }}>
            All schemas and graph checks passed.
          </div>
        ) : (
          issues.map((issue) => (
            <div
              key={issue.id}
              className="validation-row"
              onClick={() => onSelectIssue(issue)}
              title={issue.entityPath}
            >
              <span className={`badge ${issue.severity === "error" ? "badge-error" : "badge-warn"}`}>
                {issue.source}
              </span>
              <span className="entity-path">{issue.entityPath}</span>
              <span>{issue.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
