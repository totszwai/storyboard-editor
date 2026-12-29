import { afterEach, describe, expect, it, vi } from "vitest";
import type { SynthesizedAudio, TtsEngine } from "@storyboard-editor/tts";
import { ReadAloudPlayer, readAloudButtonAction, type PlayRequest } from "./audioPlayer.js";

describe("readAloudButtonAction", () => {
  it("never pauses while a sentence is being generated", () => {
    expect(readAloudButtonAction("loading")).toBe("wait");
  });

  it("toggles playback in the other states", () => {
    expect(readAloudButtonAction("playing")).toBe("pause");
    expect(readAloudButtonAction("paused")).toBe("resume");
    expect(readAloudButtonAction("idle")).toBe("start");
    expect(readAloudButtonAction("error")).toBe("start");
  });
});

class FakeAudioContext {
  state = "running";
  destination = {};
  startedSources = 0;
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { duration: length / sampleRate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const context = this;
    return {
      buffer: null as unknown,
      playbackRate: { value: 1 },
      onended: null as null | (() => void),
      connect() {},
      disconnect() {},
      stop() {},
      start() {
        context.startedSources++;
      },
    };
  }
  suspend() {
    this.state = "suspended";
    return Promise.resolve();
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  close() {
    this.state = "closed";
    return Promise.resolve();
  }
}

function createDeferredEngine() {
  const pending: Array<(audio: SynthesizedAudio) => void> = [];
  const engine = {
    id: "fake",
    label: "fake",
    onProgress: () => () => undefined,
    warmUp: () => Promise.resolve(),
    synthesize: () => new Promise<SynthesizedAudio>((resolve) => pending.push(resolve)),
    dispose: () => undefined,
  } as unknown as TtsEngine;
  const finishNext = () => pending.shift()?.({ samples: new Float32Array(2400), sampleRate: 24000 });
  return { engine, finishNext };
}

const request: PlayRequest = {
  sentences: [0, 1].map((index) => ({
    index,
    text: `Sentence ${index}.`,
    spokenText: `Sentence ${index}.`,
    start: index * 12,
    end: index * 12 + 11,
  })),
  startIndex: 0,
  narratorVoice: "am_michael",
  characterVoices: {},
  speed: 0.88,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("ReadAloudPlayer pause while generating", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("holds the generated sentence until resume instead of playing into a suspended context", async () => {
    const contexts: FakeAudioContext[] = [];
    vi.stubGlobal("AudioContext", class extends FakeAudioContext {
      constructor() {
        super();
        contexts.push(this);
      }
    });
    const { engine, finishNext } = createDeferredEngine();
    const player = new ReadAloudPlayer(engine);

    await player.play(request);
    await flush();
    expect(player.getState().status).toBe("loading");

    await player.pause();
    expect(player.getState().status).toBe("paused");

    finishNext();
    await flush();
    expect(player.getState().status).toBe("paused");
    expect(contexts[0]!.startedSources).toBe(0);

    await player.resume();
    await flush();
    expect(player.getState().status).toBe("playing");
    expect(contexts[0]!.state).toBe("running");
    expect(contexts[0]!.startedSources).toBe(1);
    player.dispose();
  });
});

describe("ReadAloudPlayer prefetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("generates up to three sentences ahead while the current one plays", async () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const requested: string[] = [];
    const engine = {
      id: "fake",
      label: "fake",
      onProgress: () => () => undefined,
      warmUp: () => Promise.resolve(),
      synthesize: (text: string) => {
        requested.push(text);
        return Promise.resolve({ samples: new Float32Array(2400), sampleRate: 24000 });
      },
      dispose: () => undefined,
    } as unknown as TtsEngine;
    const player = new ReadAloudPlayer(engine);
    const sentences = [0, 1, 2, 3, 4, 5].map((index) => ({
      index,
      text: `Sentence ${index}.`,
      spokenText: `Sentence ${index}.`,
      start: index * 12,
      end: index * 12 + 11,
    }));

    await player.play({ ...request, sentences });
    await flush();
    await flush();
    expect(player.getState().status).toBe("playing");
    expect(requested).toEqual(["Sentence 0.", "Sentence 1.", "Sentence 2.", "Sentence 3."]);
    player.dispose();
  });
});
