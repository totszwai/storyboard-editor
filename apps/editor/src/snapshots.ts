import type { EntityBaseline, ReviewEntitySnapshot } from "@storyboard-editor/changes";

const SNAPSHOT_PREFIX = "storyboard-editor.snapshots.v1:";

interface StoredSnapshot {
  revision: number;
  data: Record<string, unknown>;
  body: string;
}

type RepoSnapshotStore = Record<string, Record<string, StoredSnapshot>>;

function storageKey(repoSlug: string): string {
  return `${SNAPSHOT_PREFIX}${repoSlug}`;
}

function readStore(repoSlug: string): RepoSnapshotStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey(repoSlug));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as RepoSnapshotStore) : {};
  } catch {
    return {};
  }
}

function writeStore(repoSlug: string, store: RepoSnapshotStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(repoSlug), JSON.stringify(store));
  } catch {
    // Ignore storage quota errors in browser fallback
  }
}

export function captureEntitySnapshots(
  repoSlug: string,
  entities: ReviewEntitySnapshot[],
): void {
  if (!repoSlug || entities.length === 0) return;
  const store = readStore(repoSlug);
  let changed = false;

  for (const entity of entities) {
    if (!entity.id) continue;
    const revKey = String(entity.revision);
    const byRev = store[entity.id] ?? {};
    if (!byRev[revKey]) {
      byRev[revKey] = {
        revision: entity.revision,
        data: entity.data,
        body: entity.body,
      };
      store[entity.id] = byRev;
      changed = true;
    }
  }

  if (changed) writeStore(repoSlug, store);
}

export function getSnapshotBaseline(
  repoSlug: string,
  entityId: string,
  targetRevision: number,
): EntityBaseline | undefined {
  if (!repoSlug || !entityId || targetRevision <= 0) return undefined;
  const store = readStore(repoSlug);
  const byRev = store[entityId];
  if (!byRev) return undefined;

  const exact = byRev[String(targetRevision)];
  if (exact) {
    return {
      revision: exact.revision,
      data: exact.data,
      body: exact.body,
      source: "snapshot",
    };
  }

  // Fallback to closest saved snapshot <= targetRevision
  const candidates = Object.values(byRev)
    .filter((snap) => snap.revision <= targetRevision)
    .sort((a, b) => b.revision - a.revision);
  if (candidates.length === 0) return undefined;
  return {
    revision: candidates[0].revision,
    data: candidates[0].data,
    body: candidates[0].body,
    source: "snapshot",
  };
}
