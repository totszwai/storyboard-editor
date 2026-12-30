import type { ChangeSetLogEntry, WebhookDeliveryResult } from "./types.js";

export const DELIVERIES_FILE_PATH = ".story-editor/deliveries.json";

export type ChangeSetDeliveriesMap = Record<string, WebhookDeliveryResult[]>;

interface PersistedDeliveriesFile {
  version: 1;
  updated_at: string;
  deliveries: ChangeSetDeliveriesMap;
  /** Ids of deleted change-sets, so their sequence numbers are never handed out again. */
  deleted_ids?: string[];
}

function isDeliveryResult(value: unknown): value is WebhookDeliveryResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.participantId === "string" &&
    typeof obj.participantName === "string" &&
    typeof obj.webhookUrl === "string" &&
    (obj.status === "sent" || obj.status === "failed" || obj.status === "skipped") &&
    typeof obj.sentAt === "string"
  );
}

export function parseChangeSetDeliveries(raw: string): ChangeSetDeliveriesMap {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedDeliveriesFile>;
    if (!parsed.deliveries || typeof parsed.deliveries !== "object" || Array.isArray(parsed.deliveries)) {
      return {};
    }
    const result: ChangeSetDeliveriesMap = {};
    for (const [changeSetId, list] of Object.entries(parsed.deliveries)) {
      if (!changeSetId || !Array.isArray(list)) continue;
      const valid = list.filter(isDeliveryResult);
      if (valid.length > 0) result[changeSetId] = valid;
    }
    return result;
  } catch {
    return {};
  }
}

export function parseDeletedChangeSetIds(raw: string): string[] {
  if (!raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedDeliveriesFile>;
    return Array.isArray(parsed.deleted_ids)
      ? parsed.deleted_ids.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function serializeChangeSetDeliveries(
  deliveries: ChangeSetDeliveriesMap,
  updatedAt?: string,
  deletedIds: string[] = [],
): string {
  const doc: PersistedDeliveriesFile = {
    version: 1,
    updated_at: updatedAt ?? new Date().toISOString(),
    deliveries,
    ...(deletedIds.length > 0 ? { deleted_ids: Array.from(new Set(deletedIds)).sort() } : {}),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Merges new delivery attempts into existing ones, keeping the latest status per participant. */
export function mergeDeliveryResults(
  existing: WebhookDeliveryResult[] | undefined,
  incoming: WebhookDeliveryResult[],
): WebhookDeliveryResult[] {
  const byParticipant = new Map<string, WebhookDeliveryResult>();
  for (const item of existing ?? []) {
    byParticipant.set(item.participantId, item);
  }
  for (const item of incoming) {
    byParticipant.set(item.participantId, item);
  }
  return Array.from(byParticipant.values());
}

export function recordChangeSetDeliveries(
  map: ChangeSetDeliveriesMap,
  changeSetId: string,
  results: WebhookDeliveryResult[],
): ChangeSetDeliveriesMap {
  if (!changeSetId || results.length === 0) return map;
  return {
    ...map,
    [changeSetId]: mergeDeliveryResults(map[changeSetId], results),
  };
}

/** Delivery error recorded when a recipient had no changes by others to receive. */
export const NOTHING_TO_SEND = "nothing new from others";

/** Returns target participant IDs on a change-set that have not yet received a 2xx ("sent") delivery. */
export function getUndeliveredParticipantIds(entry: ChangeSetLogEntry): string[] {
  const targets =
    entry.payload.notify && entry.payload.notify.length > 0
      ? entry.payload.notify
      : ["fable"];
  const sentIds = new Set(
    (entry.deliveries ?? [])
      .filter((delivery) => delivery.status === "sent" || delivery.error === NOTHING_TO_SEND)
      .map((delivery) => delivery.participantId),
  );
  return targets.filter((id) => !sentIds.has(id));
}

/** Removes a deleted change-set's delivery record and remembers its id. */
export function forgetChangeSetDeliveries(
  map: ChangeSetDeliveriesMap,
  deletedIds: string[],
  changeSetId: string,
): { deliveries: ChangeSetDeliveriesMap; deletedIds: string[] } {
  const deliveries = { ...map };
  delete deliveries[changeSetId];
  return { deliveries, deletedIds: Array.from(new Set([...deletedIds, changeSetId])) };
}
