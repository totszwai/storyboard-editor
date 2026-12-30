import {
  postChangeSetToParticipants,
  type ChangeSetPayload,
  type ParticipantConfig,
  type WebhookDeliveryResult,
} from "@storyboard-editor/changes";
import { isTauriRuntime } from "./folderLoader.js";
import { loggedFetch } from "./features/network-log/loggedFetch.js";

export async function sendChangeSetWebhooks(
  payload: ChangeSetPayload,
  participants: ParticipantConfig[],
): Promise<WebhookDeliveryResult[]> {
  if (isTauriRuntime()) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    return postChangeSetToParticipants(payload, participants, {
      fetchImpl: loggedFetch(tauriFetch as unknown as typeof fetch),
      isBrowser: false,
    });
  }

  return postChangeSetToParticipants(payload, participants, {
    fetchImpl: loggedFetch(globalThis.fetch.bind(globalThis)),
    isBrowser: true,
  });
}
