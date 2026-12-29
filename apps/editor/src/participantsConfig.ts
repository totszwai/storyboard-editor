import type { ParticipantConfig } from "@storyboard-editor/changes";
import { isTauriRuntime } from "./folderLoader.js";

const STORAGE_KEY = "storyboard-editor.participants.v1";
const TAURI_CONFIG_FILENAME = "participants.json";

export const DEFAULT_PARTICIPANTS: ParticipantConfig[] = [
  {
    id: "fable",
    name: "Fable",
    webhookUrl: "",
    secret: "",
    enabled: true,
  },
];

export const PARTICIPANT_PRESETS: Omit<ParticipantConfig, "webhookUrl" | "secret">[] = [
  { id: "beatrix", name: "Beatrix (Music)", enabled: true },
  { id: "arty", name: "Arty (Art)", enabled: true },
];

function normalizeParticipants(raw: unknown): ParticipantConfig[] {
  if (!Array.isArray(raw)) return structuredClone(DEFAULT_PARTICIPANTS);
  const seen = new Set<string>();
  const out: ParticipantConfig[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim().toLowerCase() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : id,
      webhookUrl: typeof obj.webhookUrl === "string" ? obj.webhookUrl : "",
      secret: typeof obj.secret === "string" ? obj.secret : "",
      enabled: typeof obj.enabled === "boolean" ? obj.enabled : true,
    });
  }

  return out.length > 0 ? out : structuredClone(DEFAULT_PARTICIPANTS);
}

export async function loadParticipants(): Promise<ParticipantConfig[]> {
  if (isTauriRuntime()) {
    try {
      const { BaseDirectory, exists, readTextFile } = await import("@tauri-apps/plugin-fs");
      const hasFile = await exists(TAURI_CONFIG_FILENAME, { baseDir: BaseDirectory.AppConfig });
      if (hasFile) {
        const raw = await readTextFile(TAURI_CONFIG_FILENAME, { baseDir: BaseDirectory.AppConfig });
        return normalizeParticipants(JSON.parse(raw));
      }
    } catch {
      // Fall back to default participants if app config cannot be read yet
    }
    return structuredClone(DEFAULT_PARTICIPANTS);
  }

  if (typeof window === "undefined") return structuredClone(DEFAULT_PARTICIPANTS);
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_PARTICIPANTS);
    return normalizeParticipants(JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULT_PARTICIPANTS);
  }
}

export async function saveParticipants(participants: ParticipantConfig[]): Promise<void> {
  const normalized = normalizeParticipants(participants);
  const serialized = `${JSON.stringify(normalized, null, 2)}\n`;

  if (isTauriRuntime()) {
    const { BaseDirectory, exists, mkdir, writeTextFile } = await import("@tauri-apps/plugin-fs");
    if (!(await exists("", { baseDir: BaseDirectory.AppConfig }))) {
      await mkdir("", { baseDir: BaseDirectory.AppConfig, recursive: true });
    }
    await writeTextFile(TAURI_CONFIG_FILENAME, serialized, { baseDir: BaseDirectory.AppConfig });
    return;
  }

  if (typeof window !== "undefined") {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  }
}
