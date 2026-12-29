import type { SynthesizedAudio, TtsBackend, TtsEngine, TtsProgress } from "@storyboard-editor/tts";

type WorkerResponse =
  | { type: "progress"; progress: TtsProgress }
  | { type: "warmUpDone"; requestId: number; backend: "webgpu" | "wasm" }
  | { type: "audio"; requestId: number; samples: Float32Array; sampleRate: number }
  | { type: "error"; requestId: number; message: string };

interface PendingRequest<T> {
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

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
  private backend: TtsBackend = "wasm";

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
        this.emitProgress(msg.progress);
        return;
      }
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
    worker.onerror = (event) => {
      const err = new Error(event.message || "Kokoro worker crashed");
      this.emitProgress({ status: "error", message: err.message });
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
      this.worker = null;
    };
    this.worker = worker;
    return worker;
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
