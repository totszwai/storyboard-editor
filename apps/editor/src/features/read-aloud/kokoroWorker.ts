import { KokoroTTS } from "kokoro-js";
import { AutoTokenizer, StyleTextToSpeech2Model } from "@huggingface/transformers";
import {
  DEFAULT_TTS_SETTINGS,
  KOKORO_BACKEND_MODELS,
  KOKORO_SAMPLE_RATE,
  WEBGPU_FALLBACK_MESSAGE,
  shouldFallbackToWasm,
  type TtsBackend,
  type TtsProgress,
} from "@storyboard-editor/tts";

type WorkerRequest =
  | { type: "warmUp"; requestId: number; backend?: TtsBackend }
  | { type: "synthesize"; requestId: number; text: string; voice: string; speed: number; backend?: TtsBackend };

type WorkerResponse =
  | { type: "progress"; progress: TtsProgress }
  | { type: "warmUpDone"; requestId: number; backend: "webgpu" | "wasm" }
  | { type: "audio"; requestId: number; samples: Float32Array; sampleRate: number }
  | { type: "error"; requestId: number; message: string };

interface HfProgressEvent {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

type LoadedModel = Promise<{ tts: KokoroTTS; backend: "webgpu" | "wasm" }>;
const modelPromises = new Map<TtsBackend, LoadedModel>();
/** Set for the rest of the worker's life once WebGPU audio fails the self-check. */
let webGpuAudioFailed = false;


function post(msg: WorkerResponse, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    (self as unknown as Worker).postMessage(msg, transfer);
  } else {
    (self as unknown as Worker).postMessage(msg);
  }
}

async function hasWebGpu(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
    if (!nav?.gpu || typeof nav.gpu.requestAdapter !== "function") return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function createProgressForwarder(backend: "webgpu" | "wasm") {
  const fileTotals = new Map<string, { loaded: number; total: number }>();

  return (event: HfProgressEvent) => {
    const file = event.file ?? "";
    if (event.status === "progress" && typeof event.total === "number" && event.total > 0) {
      fileTotals.set(file, { loaded: event.loaded ?? 0, total: event.total });
      let loaded = 0;
      let total = 0;
      for (const entry of fileTotals.values()) {
        loaded += entry.loaded;
        total += entry.total;
      }
      const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : undefined;
      post({
        type: "progress",
        progress: { status: "downloading", file, loaded, total, percent, backend },
      });
    } else if (event.status === "initiate" || event.status === "download") {
      post({
        type: "progress",
        progress: { status: "downloading", file, backend },
      });
    } else if (event.status === "ready") {
      post({
        type: "progress",
        progress: { status: "ready", percent: 100, backend },
      });
    }
  };
}

async function loadKokoro(backend: "webgpu" | "wasm"): Promise<KokoroTTS> {
  const source = KOKORO_BACKEND_MODELS[backend];
  const progress_callback = createProgressForwarder(backend);
  if (backend === "wasm") {
    return KokoroTTS.from_pretrained(source.modelId, { dtype: source.dtype, device: backend, progress_callback });
  }
  // kokoro-js does not forward `revision`, so load the pinned files through transformers.js directly.
  const [model, tokenizer] = await Promise.all([
    StyleTextToSpeech2Model.from_pretrained(source.modelId, {
      dtype: source.dtype,
      device: backend,
      revision: source.revision,
      progress_callback,
    }),
    AutoTokenizer.from_pretrained(source.modelId, { revision: source.revision, progress_callback }),
  ]);
  return new KokoroTTS(model, tokenizer);
}

async function chooseBackends(preference: TtsBackend): Promise<Array<"webgpu" | "wasm">> {
  if (webGpuAudioFailed) return ["wasm"];
  if (preference !== "auto") return [preference];
  return (await hasWebGpu()) ? ["webgpu", "wasm"] : ["wasm"];
}

async function loadModel(preference: TtsBackend): LoadedModel {
  const cacheKey = webGpuAudioFailed ? "wasm" : preference;
  const cached = modelPromises.get(cacheKey);
  if (cached) return cached;

  const modelPromise: LoadedModel = (async () => {
    const backends = await chooseBackends(preference);
    let lastError: unknown;

    for (const backend of backends) {
      try {
        post({
          type: "progress",
          progress: { status: "loading", backend, message: `Loading Kokoro (${backend.toUpperCase()})…` },
        });
        const tts = await loadKokoro(backend);
        post({
          type: "progress",
          progress: { status: "ready", percent: 100, backend },
        });
        return { tts, backend };
      } catch (err) {
        lastError = err;
      }
    }

    modelPromises.delete(cacheKey);
    const msg = lastError instanceof Error ? lastError.message : String(lastError);
    post({ type: "progress", progress: { status: "error", message: msg } });
    throw lastError instanceof Error ? lastError : new Error(msg);
  })();

  modelPromises.set(cacheKey, modelPromise);
  return modelPromise;
}

async function generateAudio(
  tts: KokoroTTS,
  req: { text: string; voice: string; speed: number },
): Promise<{ raw: Float32Array; sampleRate: number }> {
  const audio = await tts.generate(req.text, {
    voice: req.voice as NonNullable<Parameters<KokoroTTS["generate"]>[1]>["voice"],
    speed: req.speed,
  });
  const raw =
    (audio as { audio?: Float32Array; data?: Float32Array }).audio ?? (audio as { data?: Float32Array }).data;
  if (!raw) throw new Error("Kokoro returned audio without samples.");
  return { raw, sampleRate: audio.sampling_rate || KOKORO_SAMPLE_RATE };
}

function sanitizeSamples(raw: Float32Array | ArrayLike<number>): Float32Array {
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const val = raw[i] ?? 0;
    if (!Number.isFinite(val)) out[i] = 0;
    else if (val > 1) out[i] = 1;
    else if (val < -1) out[i] = -1;
    else out[i] = val;
  }
  return out;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    const { tts, backend } = await loadModel(req.backend ?? DEFAULT_TTS_SETTINGS.backend);
    if (req.type === "warmUp") {
      post({ type: "warmUpDone", requestId: req.requestId, backend });
      return;
    }

    let generated = await generateAudio(tts, req);
    if (backend === "webgpu" && shouldFallbackToWasm(generated.raw)) {
      webGpuAudioFailed = true;
      const wasm = await loadModel("wasm");
      post({ type: "progress", progress: { status: "loading", backend: "wasm", message: WEBGPU_FALLBACK_MESSAGE } });
      generated = await generateAudio(wasm.tts, req);
      post({ type: "progress", progress: { status: "ready", percent: 100, backend: "wasm" } });
    }

    const samples = sanitizeSamples(generated.raw);
    const sampleRate = generated.sampleRate;
    post({ type: "audio", requestId: req.requestId, samples, sampleRate }, [samples.buffer]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    post({ type: "error", requestId: req.requestId, message });
  }
};
