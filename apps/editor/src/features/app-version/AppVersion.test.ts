import { afterEach, expect, it, vi } from "vitest";
import tauriConfig from "../../../../../src-tauri/tauri.conf.json";
import { getVersion } from "@tauri-apps/api/app";
import { loadAppVersion } from "./AppVersion.js";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "9.8.7") }));

afterEach(() => vi.unstubAllGlobals());

it("reads the build version in the browser and the native version in Tauri", async () => {
  vi.stubGlobal("window", {});
  expect(await loadAppVersion()).toBe(tauriConfig.version);
  expect(getVersion).not.toHaveBeenCalled();

  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  expect(await loadAppVersion()).toBe("9.8.7");

  vi.mocked(getVersion).mockRejectedValueOnce(new Error("unavailable"));
  expect(await loadAppVersion()).toBe(tauriConfig.version);
});
