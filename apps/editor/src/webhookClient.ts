import {
  postChangeSetToParticipants,
  type ChangeSetPayload,
  type ParticipantConfig,
  type WebhookDeliveryResult,
} from "@storyboard-editor/changes";
import { isTauriRuntime } from "./folderLoader.js";

export async function sendChangeSetWebhooks(
  payload: ChangeSetPayload,
  participants: ParticipantConfig[],
): Promise<WebhookDeliveryResult[]> {
  if (isTauriRuntime()) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    return postChangeSetToParticipants(payload, participants, {
      fetchImpl: tauriFetch as unknown as typeof fetch,
      isBrowser: false,
    });
  }

  return postChangeSetToParticipants(payload, participants, {
    fetchImpl: globalThis.fetch.bind(globalThis),
    isBrowser: true,
  });
}
