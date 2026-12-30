import type { ChangeSetLogEntry, WebhookDeliveryResult } from "./types.js";

export const DELIVERIES_FILE_PATH = ".story-editor/deliveries.json";

export type ChangeSetDeliveriesMap = Record<string, WebhookDeliveryResult[]>;

interface PersistedDeliveriesFile {
  version: 1;
  updated_at: string;
  deliveries: ChangeSetDeliveriesMap;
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

export function serializeChangeSetDeliveries(
  deliveries: ChangeSetDeliveriesMap,
  updatedAt?: string,
): string {
  const doc: PersistedDeliveriesFile = {
    version: 1,
    updated_at: updatedAt ?? new Date().toISOString(),
    deliveries,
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

/** Returns target participant IDs on a change-set that have not yet received a 2xx ("sent") delivery. */
export function getUndeliveredParticipantIds(entry: ChangeSetLogEntry): string[] {
  const targets =
    entry.payload.notify && entry.payload.notify.length > 0
      ? entry.payload.notify
      : ["fable"];
  const sentIds = new Set(
    (entry.deliveries ?? [])
      .filter((delivery) => delivery.status === "sent")
      .map((delivery) => delivery.participantId),
  );
  return targets.filter((id) => !sentIds.has(id));
}
