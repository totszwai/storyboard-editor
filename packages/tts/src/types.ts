export interface TtsVoice {
  id: string;
  name: string;
  label: string;
  region: "US" | "UK";
  gender: "male" | "female";
  language: "en-US" | "en-GB";
}

export interface TtsSentence {
  index: number;
  /** Exact slice from the original raw text: rawText.slice(start, end). */
  text: string;
  /** Cleaned plain text sent to the TTS synthesizer. */
  spokenText: string;
  /** Inclusive start offset in the original raw text. */
  start: number;
  /** Exclusive end offset in the original raw text. */
  end: number;
  /** Optional attributed character ID (e.g. "char:harren-kell") for quoted dialogue. */
  speakerCharId?: string;
}

export interface CastMemberHint {
  charId: string;
  names: string[];
}

export type TtsProgressStatus = "idle" | "downloading" | "loading" | "ready" | "error";

export interface TtsProgress {
  status: TtsProgressStatus;
  file?: string;
  loaded?: number;
  total?: number;
  percent?: number;
  message?: string;
  backend?: "webgpu" | "wasm";
}

export interface SynthesizedAudio {
  samples: Float32Array;
  sampleRate: number;
}

export interface TtsEngine {
  readonly id: string;
  readonly label: string;
  onProgress(listener: (progress: TtsProgress) => void): () => void;
  warmUp(): Promise<void>;
  synthesize(
    text: string,
    options: { voice: string; speed: number; signal?: AbortSignal },
  ): Promise<SynthesizedAudio>;
  dispose(): void;
}

/** Engine choice for Kokoro: "auto" tries WebGPU then falls back to WASM. */
export type TtsBackend = "auto" | "webgpu" | "wasm";

export interface TtsSettings {
  enabled: boolean;
  narratorVoice: string;
  speed: number;
  backend: TtsBackend;
  /** Optional map of story character ID (e.g. "char:kaelen-hagen") -> Kokoro voice ID. */
  characterVoices: Record<string, string>;
}
