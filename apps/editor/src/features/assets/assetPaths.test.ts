import { describe, expect, it } from "vitest";
import {
  isSameOrInside,
  joinPath,
  normalizeFsPath,
  numberedFileName,
  relativeToFolder,
  sha256Hex,
} from "./assetPaths.js";
import { conventionalAssetBaseName, uniqueAssetId, unlinkedFolderImages } from "../art-gallery/artManifestModel.js";

describe("asset paths", () => {
  it("normalizes UNC and drive paths to forward slashes", () => {
    expect(normalizeFsPath("\\\\TRUENAS\\agent\\art\\")).toBe("//TRUENAS/agent/art");
    expect(normalizeFsPath("C:\\Story\\repo\\")).toBe("C:/Story/repo");
    expect(joinPath("\\\\TRUENAS\\agent\\story", "assets/characters/mira/concept.png")).toBe(
      "//TRUENAS/agent/story/assets/characters/mira/concept.png",
    );
  });

  it("finds paths relative to a folder, case-insensitively on Windows", () => {
    expect(
      relativeToFolder(
        "\\\\truenas\\Agent\\story\\assets\\characters\\mira\\Concept.png",
        "//TRUENAS/agent/story/assets/characters/mira",
      ),
    ).toBe("Concept.png");
    expect(relativeToFolder("D:\\pics\\mira.png", "\\\\TRUENAS\\agent\\story")).toBeNull();
    expect(relativeToFolder("/data/art2/mira.png", "/data/art")).toBeNull();
    expect(isSameOrInside("C:\\Story\\Repo\\assets", "c:\\story\\repo")).toBe(true);
  });

  it("numbers copies and hashes in lowercase hex", async () => {
    expect(numberedFileName("turnaround.png", 1)).toBe("turnaround.png");
    expect(numberedFileName("turnaround.png", 3)).toBe("turnaround-3.png");
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("names stored images by convention and ids by entity slug", () => {
    expect(conventionalAssetBaseName("turnaround")).toBe("turnaround");
    expect(conventionalAssetBaseName("expression-sheet")).toBe("expressions");
    expect(conventionalAssetBaseName("concept", "gown")).toBe("variant-gown");
    expect(conventionalAssetBaseName("prop-sheet")).toBe("prop-sheet");
    expect(uniqueAssetId("kaelen-hagen", "assets/characters/kaelen-hagen/turnaround.png", new Set())).toBe(
      "asset:kaelen-hagen-turnaround",
    );
    expect(
      uniqueAssetId("kaelen-hagen", "assets/characters/kaelen-hagen/turnaround-2.png", new Set(["asset:kaelen-hagen-turnaround-2"])),
    ).toBe("asset:kaelen-hagen-turnaround-2-2");
  });

  it("shows folder images that are not linked yet", () => {
    const linked = [{ asset_id: "asset:mira-concept", path: "assets/characters/mira/concept.png", label: "" }];
    expect(
      unlinkedFolderImages(["assets/characters/mira/concept.png", "assets/characters/mira/turnaround.png"], linked).map(
        (image) => [image.path, image.unlinked],
      ),
    ).toEqual([["assets/characters/mira/turnaround.png", true]]);
  });
});
