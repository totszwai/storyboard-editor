import type { TtsSettings, TtsVoice } from "./types.js";

export const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
/** WebGPU needs fp32 weights; fp16/q8 on WebGPU can produce static. WASM uses the lighter q8 model. */
export const KOKORO_MODEL_DTYPE = "fp32" as const;
export const KOKORO_WASM_DTYPE = "q8" as const;

/**
 * Model source per backend. WebGPU uses a patched fp32 graph that replaces the vocoder
 * ConvTranspose layers, which onnxruntime-web's WebGPU backend computes incorrectly.
 * The revision is pinned to a commit so the patched weights cannot change underneath us.
 */
export const KOKORO_BACKEND_MODELS = {
  wasm: { modelId: KOKORO_MODEL_ID, revision: "main", dtype: KOKORO_WASM_DTYPE },
  webgpu: {
    modelId: "DevAmarnadhCG/Kokoro-82M-v1.0-ONNX-webgpu",
    revision: "7d1a298d7e12fbfdd1e24a1d35f6c5181a0ad41a",
    dtype: KOKORO_MODEL_DTYPE,
  },
} as const;
export const KOKORO_MODEL_SIZE_MB = 92;
export const KOKORO_WEBGPU_MODEL_SIZE_MB = 320;

/** Download size label for the selected engine; Auto may fetch either model. */
export function kokoroModelSizeLabel(backend: TtsSettings["backend"]): string {
  if (backend === "wasm") return "~" + KOKORO_MODEL_SIZE_MB + " MB";
  if (backend === "webgpu") return "~" + KOKORO_WEBGPU_MODEL_SIZE_MB + " MB";
  return "~" + KOKORO_WEBGPU_MODEL_SIZE_MB + " MB on WebGPU, ~" + KOKORO_MODEL_SIZE_MB + " MB on WASM";
}
export const KOKORO_SAMPLE_RATE = 24_000;

export const DEFAULT_NARRATOR_VOICE = "am_michael";

export const TTS_SPEED_OPTIONS = [0.75, 0.88, 0.9, 1.0, 1.15, 1.25, 1.5] as const;

const RAW_VOICES: ReadonlyArray<[string, string, "US" | "UK", "male" | "female"]> = [
  ["am_michael", "Michael", "US", "male"],
  ["bm_george", "George", "UK", "male"],
  ["am_fenrir", "Fenrir", "US", "male"],
  ["bm_daniel", "Daniel", "UK", "male"],
  ["bm_fable", "Fable", "UK", "male"],
  ["bm_lewis", "Lewis", "UK", "male"],
  ["am_adam", "Adam", "US", "male"],
  ["am_echo", "Echo", "US", "male"],
  ["am_eric", "Eric", "US", "male"],
  ["am_liam", "Liam", "US", "male"],
  ["am_onyx", "Onyx", "US", "male"],
  ["am_puck", "Puck", "US", "male"],
  ["am_santa", "Santa", "US", "male"],
  ["af_heart", "Heart", "US", "female"],
  ["af_bella", "Bella", "US", "female"],
  ["af_sarah", "Sarah", "US", "female"],
  ["af_nova", "Nova", "US", "female"],
  ["af_sky", "Sky", "US", "female"],
  ["bf_emma", "Emma", "UK", "female"],
  ["bf_isabella", "Isabella", "UK", "female"],
];

export const KOKORO_VOICES: readonly TtsVoice[] = RAW_VOICES.map(([id, name, region, gender]) => ({
  id,
  name,
  label: `${name} (${region}, ${gender})`,
  region,
  gender,
  language: region === "US" ? "en-US" : "en-GB",
}));

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
  enabled: true,
  narratorVoice: DEFAULT_NARRATOR_VOICE,
  speed: 0.88,
  backend: "auto",
  characterVoices: {},
};

export function resolveKokoroVoice(voiceId: string | undefined): TtsVoice {
  const match = KOKORO_VOICES.find((v) => v.id === voiceId);
  return match ?? KOKORO_VOICES[0]!;
}
