import { computeHmacSha256Hex, formatSignatureHeader } from "./signing.js";
import type {
  ChangeSetPayload,
  ParticipantConfig,
  WebhookDeliveryResult,
} from "./types.js";

export const CHANGE_SET_EVENT_HEADER = "X-Story-Editor-Event";
export const CHANGE_SET_SIGNATURE_HEADER = "X-Story-Editor-Signature";
export const CHANGE_SET_EVENT_VALUE = "change-set";
export const CHANGESETS_DIR_PATH = ".story-editor/changesets";

const utf8Encoder = new TextEncoder();

function formatYyyymmdd(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

export function formatChangeSetId(date: Date = new Date(), sequence = 1): string {
  const seq = String(Math.max(1, Math.floor(sequence))).padStart(3, "0");
  return `cs:${formatYyyymmdd(date)}-${seq}`;
}

export function nextChangeSetId(existingIds: string[], date: Date = new Date()): string {
  const prefix = `cs:${formatYyyymmdd(date)}-`;
  let maxSeq = 0;
  for (const id of existingIds) {
    if (!id.startsWith(prefix)) continue;
    const suffix = id.slice(prefix.length);
    const parsed = Number.parseInt(suffix, 10);
    if (Number.isInteger(parsed) && parsed > maxSeq) {
      maxSeq = parsed;
    }
  }
  return formatChangeSetId(date, maxSeq + 1);
}

/**
 * Maps a change-set id (cs:YYYYMMDD-NNN) to a Windows-safe path under .story-editor/changesets/.
 */
export function changeSetLogPath(changeSetId: string): string {
  const safeName = changeSetId.replace(/[^a-zA-Z0-9_-]/g, "-");
  return `${CHANGESETS_DIR_PATH}/${safeName}.json`;
}

function normalizeBearerToken(secret: string): string {
  return secret.trim().replace(/^(?:authorization:\s*)?bearer\s+/i, "").trim();
}

function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export interface BuildWebhookHeadersOptions {
  /** Include Authorization: Bearer <token> alongside HMAC headers (only safe over HTTPS). */
  includeBearer?: boolean;
}

export async function buildWebhookHeaders(
  rawBody: string,
  secret: string,
  options: BuildWebhookHeadersOptions = {},
): Promise<Record<string, string>> {
  const trimmedSecret = secret.trim();
  const hex = await computeHmacSha256Hex(trimmedSecret, rawBody);
  const signature = formatSignatureHeader(hex);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [CHANGE_SET_EVENT_HEADER]: CHANGE_SET_EVENT_VALUE,
    [CHANGE_SET_SIGNATURE_HEADER]: signature,
    "X-Hub-Signature-256": signature,
  };
  if (options.includeBearer) {
    const token = normalizeBearerToken(trimmedSecret);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
}

function listAuthHeaderNames(headers: Record<string, string>): string[] {
  return Object.keys(headers).filter(
    (name) => name === CHANGE_SET_SIGNATURE_HEADER || name === "X-Hub-Signature-256" || name === "Authorization",
  );
}

export interface PostWebhookOptions {
  fetchImpl?: typeof fetch;
  isBrowser?: boolean;
}

export async function postChangeSetToParticipant(
  payload: ChangeSetPayload,
  participant: ParticipantConfig,
  options: PostWebhookOptions = {},
): Promise<WebhookDeliveryResult> {
  const sentAt = new Date().toISOString();
  const url = participant.webhookUrl.trim();
  if (!url) {
    return {
      participantId: participant.id,
      participantName: participant.name,
      webhookUrl: "",
      status: "skipped",
      error: "No webhook URL configured",
      sentAt,
    };
  }

  const rawBody = JSON.stringify(payload);
  const bodyBytes = utf8Encoder.encode(rawBody).byteLength;
  const headers = await buildWebhookHeaders(rawBody, participant.secret, {
    includeBearer: isHttpsUrl(url),
  });
  const sentHeaders = listAuthHeaderNames(headers);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  try {
    const response = await fetchFn(url, {
      method: "POST",
      headers,
      body: rawBody,
    });
    if (response.ok) {
      return {
        participantId: participant.id,
        participantName: participant.name,
        webhookUrl: url,
        status: "sent",
        httpStatus: response.status,
        sentHeaders,
        bodyBytes,
        sentAt,
      };
    }
    const text = await response.text().catch(() => "");
    return {
      participantId: participant.id,
      participantName: participant.name,
      webhookUrl: url,
      status: "failed",
      httpStatus: response.status,
      error: text ? `HTTP ${response.status}: ${text.slice(0, 160)}` : `HTTP ${response.status}`,
      sentHeaders,
      bodyBytes,
      sentAt,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      participantId: participant.id,
      participantName: participant.name,
      webhookUrl: url,
      status: "failed",
      error: message,
      corsWarning: Boolean(options.isBrowser),
      sentHeaders,
      bodyBytes,
      sentAt,
    };
  }
}

export async function postChangeSetToParticipants(
  payload: ChangeSetPayload,
  participants: ParticipantConfig[],
  options: PostWebhookOptions = {},
): Promise<WebhookDeliveryResult[]> {
  return Promise.all(
    participants.map((participant) => postChangeSetToParticipant(payload, participant, options)),
  );
}

/**
 * Next change-set id for a notify. The sequence continues past every id already used today,
 * including deleted change-sets whose ids are remembered, so a deleted id is never reused and
 * cannot inherit an old delivery record.
 */
export function nextUnusedChangeSetId(
  existingIds: string[],
  reservedIds: string[] = [],
  date: Date = new Date(),
): string {
  return nextChangeSetId([...existingIds, ...reservedIds], date);
}
