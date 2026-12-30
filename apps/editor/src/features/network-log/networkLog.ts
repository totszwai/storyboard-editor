export interface NetworkLogEntry {
  id: number;
  startedAt: number;
  method: string;
  url: string;
  status: number | null;
  error: string | null;
  durationMs: number;
  responsePreview: string;
  requestHeaders: [string, string][];
  responseHeaders: [string, string][];
  requestBodyBytes: number;
}

export const NETWORK_LOG_LIMIT = 100;
export const RESPONSE_PREVIEW_CHARS = 500;

let entries: NetworkLogEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Newest first. */
export function getNetworkLog(): readonly NetworkLogEntry[] {
  return entries;
}

export function addNetworkLogEntry(entry: Omit<NetworkLogEntry, "id">): void {
  entries = [{ ...entry, id: nextId++ }, ...entries].slice(0, NETWORK_LOG_LIMIT);
  notify();
}

export function clearNetworkLog(): void {
  entries = [];
  notify();
}

export function subscribeNetworkLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isFailedRequest(entry: NetworkLogEntry): boolean {
  return entry.error !== null || (entry.status !== null && entry.status >= 400);
}

export function countFailedRequests(log: readonly NetworkLogEntry[]): number {
  return log.filter(isFailedRequest).length;
}

const SIGNATURE_HEADER = /signature/i;
const SECRET_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie)$|secret|token|api-key/i;

export function redactHeaderValue(name: string, value: string): string {
  if (SIGNATURE_HEADER.test(name)) {
    const match = /^(sha256=)?([0-9a-f]{0,8})/i.exec(value);
    const prefix = match?.[1] ?? "";
    const shown = match?.[2] ?? "";
    return value.length > prefix.length + shown.length ? `${prefix}${shown}…` : value;
  }
  if (/^(proxy-)?authorization$/i.test(name)) {
    const scheme = value.trim().split(/\s+/)[0] ?? "";
    return scheme && scheme !== value.trim() ? `${scheme} …` : "…";
  }
  if (SECRET_HEADER.test(name)) return "…";
  return value;
}

export function redactHeaders(headers: Headers): [string, string][] {
  const result: [string, string][] = [];
  headers.forEach((value, name) => result.push([name, redactHeaderValue(name, value)]));
  return result;
}

/** Drop credentials and query/fragment, which can carry tokens. */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    const hadQuery = parsed.search !== "" || parsed.hash !== "";
    parsed.search = "";
    parsed.hash = "";
    return hadQuery ? `${parsed.toString()}?…` : parsed.toString();
  } catch {
    return url.split(/[?#]/)[0] ?? url;
  }
}
