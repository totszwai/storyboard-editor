import { DEFAULT_TTS_SETTINGS, type SynthesizedAudio, type TtsBackend, type TtsEngine, type TtsProgress } from "@storyboard-editor/tts";

type WorkerResponse =
  | { type: "progress"; progress: TtsProgress }
  | { type: "warmUpDone"; requestId: number; backend: "webgpu" | "wasm" }
  | { type: "audio"; requestId: number; samples: Float32Array; sampleRate: number }
  | { type: "error"; requestId: number; message: string };

interface PendingRequest<T> {
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

/** Fail a request only after this long with no reply and no progress from the worker. */
export const WORKER_STALL_TIMEOUT_MS = 5 * 60 * 1000;

function abortError(): Error {
  const err = new Error("Synthesis aborted");
  err.name = "AbortError";
  return err;
}

export class KokoroWorkerEngine implements TtsEngine {
  readonly id = "kokoro";
  readonly label = "Kokoro-82M (Local)";

  private worker: Worker | null = null;
  private nextRequestId = 1;
  private pending = new Map<number, PendingRequest<unknown>>();
  private listeners = new Set<(progress: TtsProgress) => void>();
  private lastProgress: TtsProgress = { status: "idle" };
  private queue: Promise<void> = Promise.resolve();
  private backend: TtsBackend = DEFAULT_TTS_SETTINGS.backend;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;

  setBackend(backend: TtsBackend): void {
    this.backend = backend;
  }

  onProgress(listener: (progress: TtsProgress) => void): () => void {
    this.listeners.add(listener);
    listener(this.lastProgress);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitProgress(progress: TtsProgress) {
    this.lastProgress = progress;
    for (const listener of this.listeners) {
      listener(progress);
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./kokoroWorker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.type === "progress") {
        if (this.pending.size > 0) this.watchForStall();
        this.emitProgress(msg.progress);
        return;
      }
      if (this.pending.size <= 1) this.clearStallTimer();
      const entry = this.pending.get(msg.requestId);
      if (!entry) return;
      this.pending.delete(msg.requestId);

      if (msg.type === "error") {
        entry.reject(new Error(msg.message));
      } else if (msg.type === "warmUpDone") {
        entry.resolve(undefined);
      } else if (msg.type === "audio") {
        entry.resolve({ samples: msg.samples, sampleRate: msg.sampleRate } satisfies SynthesizedAudio);
      }
    };
    worker.onmessageerror = () => {
      this.failWorker(new Error("Kokoro worker sent an unreadable message"));
    };
    worker.onerror = (event) => {
      this.failWorker(new Error(event.message || "Kokoro worker crashed"));
    };
    this.worker = worker;
    return worker;
  }

  private failWorker(err: Error) {
    this.clearStallTimer();
    this.emitProgress({ status: "error", message: err.message });
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  /** Restart the stall countdown; any worker message counts as progress. */
  private watchForStall() {
    this.clearStallTimer();
    this.stallTimer = setTimeout(() => {
      this.failWorker(new Error("Kokoro worker stopped responding"));
    }, WORKER_STALL_TIMEOUT_MS);
  }

  private clearStallTimer() {
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.stallTimer = null;
  }

  private enqueue<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortError());
    const result = this.queue.then(() => {
      if (signal?.aborted) throw abortError();
      return run();
    });
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  warmUp(): Promise<void> {
    return this.enqueue(undefined, () => {
      const worker = this.ensureWorker();
      const requestId = this.nextRequestId++;
      return new Promise<void>((resolve, reject) => {
        this.pending.set(requestId, {
          resolve: () => resolve(),
          reject,
        });
        this.watchForStall();
        worker.postMessage({ type: "warmUp", requestId, backend: this.backend });
      });
    });
  }

  synthesize(
    text: string,
    options: { voice: string; speed: number; signal?: AbortSignal },
  ): Promise<SynthesizedAudio> {
    return this.enqueue(options.signal, () => {
      const worker = this.ensureWorker();
      const requestId = this.nextRequestId++;
      return new Promise<SynthesizedAudio>((resolve, reject) => {
        const onAbort = () => {
          this.pending.delete(requestId);
          reject(abortError());
        };
        if (options.signal?.aborted) {
          reject(abortError());
          return;
        }
        options.signal?.addEventListener("abort", onAbort, { once: true });
        this.pending.set(requestId, {
          resolve: (audio) => {
            options.signal?.removeEventListener("abort", onAbort);
            resolve(audio as SynthesizedAudio);
          },
          reject: (err) => {
            options.signal?.removeEventListener("abort", onAbort);
            reject(err);
          },
        });
        this.watchForStall();
        worker.postMessage({
          type: "synthesize",
          requestId,
          text,
          voice: options.voice,
          speed: options.speed,
          backend: this.backend,
        });
      });
    });
  }

  dispose(): void {
    this.clearStallTimer();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const err = abortError();
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
  }
}

let sharedEngine: KokoroWorkerEngine | null = null;

export function getSharedKokoroEngine(): KokoroWorkerEngine {
  if (!sharedEngine) {
    sharedEngine = new KokoroWorkerEngine();
  }
  return sharedEngine;
}
