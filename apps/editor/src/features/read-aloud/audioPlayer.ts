import type {
  SynthesizedAudio,
  TtsEngine,
  TtsProgress,
  TtsSentence,
} from "@storyboard-editor/tts";

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface PlaybackState {
  status: PlaybackStatus;
  currentIndex: number;
  total: number;
  activeSentence: TtsSentence | null;
  error: string | null;
  progress: TtsProgress;
}

export interface PlayRequest {
  sentences: readonly TtsSentence[];
  startIndex: number;
  narratorVoice: string;
  characterVoices: Readonly<Record<string, string>>;
  speed: number;
}

const PREFETCH_AHEAD = 3;

export type ReadAloudButtonAction = "start" | "pause" | "resume" | "wait";

/** What the Play/Pause button does. While a sentence is being generated it must not pause. */
export function readAloudButtonAction(status: PlaybackStatus): ReadAloudButtonAction {
  if (status === "playing") return "pause";
  if (status === "paused") return "resume";
  if (status === "loading") return "wait";
  return "start";
}

export const VOICE_PREVIEW_SAMPLE =
  "The Copper Mill smelled of braised pork, river mist, and warm machine grease.";

export class ReadAloudPlayer {
  private audioCtx: AudioContext | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private sessionId = 0;
  private abortController: AbortController | null = null;
  private prefetchCache = new Map<number, Promise<SynthesizedAudio>>();
  private paused = false;
  private resumeWaiters: Array<() => void> = [];
  private sentences: readonly TtsSentence[] = [];
  private narratorVoice = "am_michael";
  private characterVoices: Readonly<Record<string, string>> = {};
  private speed = 0.88;
  private currentSynthSpeed = 1.0;
  private state: PlaybackState = {
    status: "idle",
    currentIndex: -1,
    total: 0,
    activeSentence: null,
    error: null,
    progress: { status: "idle" },
  };
  private listeners = new Set<(state: PlaybackState) => void>();
  private unsubProgress: (() => void) | null = null;

  constructor(private readonly engine: TtsEngine) {
    this.unsubProgress = engine.onProgress((progress) => {
      this.patchState({ progress });
    });
  }

  subscribe(listener: (state: PlaybackState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): PlaybackState {
    return this.state;
  }

  private patchState(patch: Partial<PlaybackState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === "closed") {
      this.audioCtx = new AudioContext();
    }
    return this.audioCtx;
  }

  private voiceForSentence(sentence: TtsSentence): string {
    if (sentence.speakerCharId) {
      const mapped = this.characterVoices[sentence.speakerCharId];
      if (mapped) return mapped;
    }
    return this.narratorVoice;
  }

  private fetchSentenceAudio(index: number, signal: AbortSignal): Promise<SynthesizedAudio> {
    const cached = this.prefetchCache.get(index);
    if (cached) return cached;
    const sentence = this.sentences[index];
    if (!sentence) return Promise.reject(new Error("Sentence index out of range"));
    const promise = this.engine.synthesize(sentence.spokenText, {
      voice: this.voiceForSentence(sentence),
      speed: this.speed,
      signal,
    });
    this.prefetchCache.set(index, promise);
    return promise;
  }

  async play(request: PlayRequest): Promise<void> {
    this.stopInternal(false);
    if (request.sentences.length === 0) {
      this.patchState({
        status: "idle",
        currentIndex: -1,
        total: 0,
        activeSentence: null,
        error: null,
      });
      return;
    }

    const ctx = this.ensureAudioContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    this.paused = false;
    this.sentences = request.sentences;
    this.narratorVoice = request.narratorVoice;
    this.characterVoices = request.characterVoices;
    this.speed = request.speed;

    const startIndex = Math.max(0, Math.min(request.startIndex, request.sentences.length - 1));
    const sessionId = ++this.sessionId;
    const controller = new AbortController();
    this.abortController = controller;

    void this.runLoop(sessionId, startIndex, controller.signal);
  }

  private async runLoop(sessionId: number, startIndex: number, signal: AbortSignal): Promise<void> {
    for (let idx = startIndex; idx < this.sentences.length; idx++) {
      if (sessionId !== this.sessionId || signal.aborted) return;
      const sentence = this.sentences[idx]!;
      this.patchState({
        status: "loading",
        currentIndex: idx,
        total: this.sentences.length,
        activeSentence: sentence,
        error: null,
      });

      let audio: SynthesizedAudio;
      try {
        this.currentSynthSpeed = this.speed;
        audio = await this.fetchSentenceAudio(idx, signal);
      } catch (err) {
        if (sessionId !== this.sessionId || signal.aborted) return;
        const message = err instanceof Error ? err.message : String(err);
        this.patchState({ status: "error", error: message });
        return;
      }

      if (sessionId !== this.sessionId || signal.aborted) return;

      // Paused while this sentence was still being generated: hold it until resume().
      if (this.paused) await this.waitForResume();
      if (sessionId !== this.sessionId || signal.aborted) return;

      // Pre-generate the next few sentences while the current one plays.
      this.prefetchAhead(idx, signal);

      this.patchState({
        status: "playing",
        currentIndex: idx,
        total: this.sentences.length,
        activeSentence: sentence,
        error: null,
      });

      try {
        await this.playBuffer(audio, sessionId);
      } catch {
        if (sessionId !== this.sessionId || signal.aborted) return;
      }

      this.prefetchCache.delete(idx);
    }

    if (sessionId === this.sessionId) {
      this.patchState({
        status: "idle",
        currentIndex: -1,
        total: 0,
        activeSentence: null,
        error: null,
      });
    }
  }

  private waitForResume(): Promise<void> {
    return new Promise<void>((resolve) => this.resumeWaiters.push(resolve));
  }

  private releaseResumeWaiters() {
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private prefetchAhead(index: number, signal: AbortSignal) {
    const last = Math.min(index + PREFETCH_AHEAD, this.sentences.length - 1);
    for (let next = index + 1; next <= last; next++) {
      void this.fetchSentenceAudio(next, signal).catch(() => undefined);
    }
  }

  private playBuffer(audio: SynthesizedAudio, sessionId: number): Promise<void> {
    const ctx = this.ensureAudioContext();
    const buffer = ctx.createBuffer(1, audio.samples.length, audio.sampleRate);
    buffer.getChannelData(0).set(audio.samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = this.speed / this.currentSynthSpeed;
    source.connect(ctx.destination);
    this.activeSource = source;

    return new Promise<void>((resolve) => {
      source.onended = () => {
        if (this.activeSource === source) this.activeSource = null;
        resolve();
      };
      if (sessionId !== this.sessionId) {
        resolve();
        return;
      }
      source.start();
    });
  }

  async pause(): Promise<void> {
    if (this.state.status !== "playing" && this.state.status !== "loading") return;
    this.paused = true;
    if (this.audioCtx && this.audioCtx.state === "running") {
      await this.audioCtx.suspend();
    }
    this.patchState({ status: "paused" });
  }

  async resume(): Promise<void> {
    if (this.state.status !== "paused") return;
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      await this.audioCtx.resume();
    }
    this.paused = false;
    this.releaseResumeWaiters();
    // Still generating the current sentence: show loading; runLoop starts it when ready.
    const stillGenerating = !this.activeSource && this.state.currentIndex >= 0;
    this.patchState({ status: stillGenerating ? "loading" : "playing" });
  }

  skip(delta: number): void {
    if (this.sentences.length === 0 || this.state.currentIndex < 0) return;
    const target = Math.max(0, Math.min(this.sentences.length - 1, this.state.currentIndex + delta));
    void this.play({
      sentences: this.sentences,
      startIndex: target,
      narratorVoice: this.narratorVoice,
      characterVoices: this.characterVoices,
      speed: this.speed,
    });
  }

  setSpeed(nextSpeed: number): void {
    this.speed = nextSpeed;
    this.prefetchCache.clear();
    if (this.activeSource && this.currentSynthSpeed > 0) {
      this.activeSource.playbackRate.value = nextSpeed / this.currentSynthSpeed;
    }
  }

  async previewVoice(voiceId: string, speed: number): Promise<void> {
    await this.play({
      sentences: [
        {
          index: 0,
          text: VOICE_PREVIEW_SAMPLE,
          spokenText: VOICE_PREVIEW_SAMPLE,
          start: 0,
          end: VOICE_PREVIEW_SAMPLE.length,
        },
      ],
      startIndex: 0,
      narratorVoice: voiceId,
      characterVoices: {},
      speed,
    });
  }

  stop(): void {
    this.stopInternal(true);
  }

  private stopInternal(emitIdle: boolean) {
    this.sessionId++;
    this.paused = false;
    this.releaseResumeWaiters();
    this.abortController?.abort();
    this.abortController = null;
    this.prefetchCache.clear();
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // Ignore already-stopped source errors.
      }
      this.activeSource = null;
    }
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => undefined);
    }
    if (emitIdle) {
      this.patchState({
        status: "idle",
        currentIndex: -1,
        total: 0,
        activeSentence: null,
        error: null,
      });
    }
  }

  dispose(): void {
    this.stopInternal(false);
    this.unsubProgress?.();
    this.unsubProgress = null;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
  }
}
