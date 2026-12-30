import { useState, useSyncExternalStore } from "react";
import {
  clearNetworkLog,
  countFailedRequests,
  getNetworkLog,
  isFailedRequest,
  subscribeNetworkLog,
  type NetworkLogEntry,
} from "./networkLog.js";

export function useNetworkLog(): readonly NetworkLogEntry[] {
  return useSyncExternalStore(subscribeNetworkLog, getNetworkLog, getNetworkLog);
}

function HeaderList({ title, headers }: { title: string; headers: [string, string][] }) {
  return (
    <div className="network-detail-block">
      <div className="network-detail-title">{title}</div>
      {headers.length === 0 ? (
        <div className="network-detail-empty">(none)</div>
      ) : (
        headers.map(([name, value]) => (
          <div key={name} className="network-header-row">
            <span className="network-header-name">{name}:</span> <span>{value}</span>
          </div>
        ))
      )}
    </div>
  );
}

function NetworkRow({ entry }: { entry: NetworkLogEntry }) {
  const [expanded, setExpanded] = useState(false);
  const failed = isFailedRequest(entry);
  return (
    <div className={`network-entry ${failed ? "failed" : ""}`}>
      <button
        type="button"
        className="network-entry-row"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className="tree-caret">{expanded ? "▾" : "▸"}</span>
        <span className="network-time">{new Date(entry.startedAt).toLocaleTimeString()}</span>
        <span className="network-method">{entry.method}</span>
        <span className={`network-status ${failed ? "failed" : ""}`} title={entry.error ?? undefined}>
          {entry.error !== null ? "ERR" : entry.status}
        </span>
        <span className="network-url" title={entry.url}>{entry.url}</span>
        <span className="network-duration">{entry.durationMs} ms</span>
      </button>
      {expanded && (
        <div className="network-entry-detail">
          {entry.error !== null && <div className="network-error">Network error: {entry.error}</div>}
          <div className="network-detail-block">
            <div className="network-detail-title">Request body</div>
            <div>{entry.requestBodyBytes} bytes</div>
          </div>
          <HeaderList title="Request headers" headers={entry.requestHeaders} />
          <HeaderList title="Response headers" headers={entry.responseHeaders} />
          <div className="network-detail-block">
            <div className="network-detail-title">Response body</div>
            <pre className="network-body">{entry.responsePreview || "(empty)"}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function NetworkLogPanel() {
  const log = useNetworkLog();
  const failedCount = countFailedRequests(log);
  return (
    <div className="network-log" aria-label="Network log">
      <div className="network-log-toolbar">
        <span>
          {log.length} request{log.length === 1 ? "" : "s"}
          {failedCount > 0 && <span className="network-status failed"> · {failedCount} failed</span>}
        </span>
        <button type="button" className="btn-xs btn-ghost" onClick={clearNetworkLog} disabled={log.length === 0}>
          Clear
        </button>
      </div>
      <div className="network-log-list">
        {log.length === 0 && (
          <div className="problems-empty network-empty">No requests yet. Notify deliveries appear here.</div>
        )}
        {log.map((entry) => (
          <NetworkRow key={entry.id} entry={entry} />
        ))}
      </div>
    </div>
  );
}
