import { describe, expect, it } from "vitest";
import {
  isSameOrInside,
  joinPath,
  normalizeFsPath,
  numberedFileName,
  relativeToFolder,
  sha256Hex,
} from "./assetPaths.js";
import { assetFolderProblem, storySettingsKey } from "./assetFiles.js";

describe("asset paths", () => {
  it("normalizes UNC and drive paths to forward slashes", () => {
    expect(normalizeFsPath("\\\\TRUENAS\\agent\\art\\")).toBe("//TRUENAS/agent/art");
    expect(normalizeFsPath("C:\\Story\\repo\\")).toBe("C:/Story/repo");
    expect(joinPath("\\\\TRUENAS\\agent\\art", "mira.png")).toBe("//TRUENAS/agent/art/mira.png");
  });

  it("finds paths relative to the asset folder, case-insensitively on Windows", () => {
    expect(relativeToFolder("\\\\truenas\\Agent\\art\\chars\\mira.png", "\\\\TRUENAS\\agent\\art")).toBe("chars/mira.png");
    expect(relativeToFolder("D:\\pics\\mira.png", "\\\\TRUENAS\\agent\\art")).toBeNull();
    expect(relativeToFolder("/data/art2/mira.png", "/data/art")).toBeNull();
  });

  it("refuses an asset folder inside the story repo", () => {
    expect(isSameOrInside("C:\\Story\\Repo\\assets", "c:\\story\\repo")).toBe(true);
    expect(assetFolderProblem("//TRUENAS/agent/story/art", "\\\\TRUENAS\\agent\\story")).toMatch(/outside/);
    expect(assetFolderProblem("\\\\TRUENAS\\agent\\story", "\\\\TRUENAS\\agent\\story")).toMatch(/outside/);
    expect(assetFolderProblem("\\\\TRUENAS\\agent\\art", "\\\\TRUENAS\\agent\\story")).toBeNull();
  });

  it("keys settings per story", () => {
    expect(storySettingsKey({ mode: "tauri", rootPath: "\\\\TRUENAS\\agent\\Story" }, "Story")).toBe("//truenas/agent/story");
  });

  it("numbers copies and hashes in lowercase hex", async () => {
    expect(numberedFileName("mira.png", 1)).toBe("mira.png");
    expect(numberedFileName("mira.png", 3)).toBe("mira-3.png");
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
