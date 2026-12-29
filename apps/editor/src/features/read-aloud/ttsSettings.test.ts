import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTtsSettings } from "./ttsSettings.js";

function stubStoredSettings(stored: unknown): void {
  const raw = stored === undefined ? null : JSON.stringify(stored);
  vi.stubGlobal("localStorage", { getItem: () => raw });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadTtsSettings backend", () => {
  it("defaults to auto when nothing is stored", () => {
    stubStoredSettings(undefined);
    expect(loadTtsSettings().backend).toBe("auto");
  });

  it("defaults to auto for settings saved before the backend option existed", () => {
    stubStoredSettings({ enabled: true, narratorVoice: "am_michael", speed: 0.88 });
    expect(loadTtsSettings().backend).toBe("auto");
  });

  it("keeps a valid stored backend", () => {
    stubStoredSettings({ backend: "wasm" });
    expect(loadTtsSettings().backend).toBe("wasm");
    stubStoredSettings({ backend: "webgpu" });
    expect(loadTtsSettings().backend).toBe("webgpu");
    stubStoredSettings({ backend: "auto" });
    expect(loadTtsSettings().backend).toBe("auto");
  });

  it("falls back to auto for an invalid backend", () => {
    stubStoredSettings({ backend: "cuda" });
    expect(loadTtsSettings().backend).toBe("auto");
  });
});
