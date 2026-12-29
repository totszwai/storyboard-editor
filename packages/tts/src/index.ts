export type {
  CastMemberHint,
  SynthesizedAudio,
  TtsBackend,
  TtsEngine,
  TtsProgress,
  TtsProgressStatus,
  TtsSentence,
  TtsSettings,
  TtsVoice,
} from "./types.js";

export {
  DEFAULT_NARRATOR_VOICE,
  DEFAULT_TTS_SETTINGS,
  KOKORO_MODEL_DTYPE,
  KOKORO_WASM_DTYPE,
  KOKORO_BACKEND_MODELS,
  KOKORO_MODEL_ID,
  KOKORO_MODEL_SIZE_MB,
  KOKORO_WEBGPU_MODEL_SIZE_MB,
  kokoroModelSizeLabel,
  KOKORO_SAMPLE_RATE,
  KOKORO_VOICES,
  TTS_SPEED_OPTIONS,
  resolveKokoroVoice,
} from "./voices.js";

export { WEBGPU_FALLBACK_MESSAGE, WEBGPU_MAX_PEAK, checkAudioSamples, shouldFallbackToWasm } from "./audioCheck.js";
export type { AudioCheck } from "./audioCheck.js";

export {
  buildCastHints,
  cleanMarkdownForSpeech,
  extractSelectionSentences,
  findFrontmatterEnd,
  findSentenceIndexAtCaret,
  splitIntoSentences,
} from "./textPrep.js";
