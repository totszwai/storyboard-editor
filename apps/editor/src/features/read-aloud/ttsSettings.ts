import {
  DEFAULT_NARRATOR_VOICE,
  DEFAULT_TTS_SETTINGS,
  type TtsSettings,
} from "@storyboard-editor/tts";

const STORAGE_KEY = "storyboard-editor.tts-settings.v1";

export function loadTtsSettings(): TtsSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TTS_SETTINGS, characterVoices: {} };
    const parsed = JSON.parse(raw) as Partial<TtsSettings>;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_TTS_SETTINGS.enabled,
      narratorVoice:
        typeof parsed.narratorVoice === "string" && parsed.narratorVoice
          ? parsed.narratorVoice
          : DEFAULT_NARRATOR_VOICE,
      speed:
        typeof parsed.speed === "number" && parsed.speed >= 0.5 && parsed.speed <= 2.0
          ? parsed.speed
          : DEFAULT_TTS_SETTINGS.speed,
      backend:
        parsed.backend === "auto" || parsed.backend === "webgpu" || parsed.backend === "wasm"
          ? parsed.backend
          : DEFAULT_TTS_SETTINGS.backend,
      characterVoices:
        parsed.characterVoices && typeof parsed.characterVoices === "object"
          ? { ...parsed.characterVoices }
          : {},
    };
  } catch {
    return { ...DEFAULT_TTS_SETTINGS, characterVoices: {} };
  }
}

export function saveTtsSettings(settings: TtsSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}
