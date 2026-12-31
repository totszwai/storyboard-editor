import { describe, expect, it } from "vitest";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import { isAssetPathUsedElsewhere, removeArtImage } from "./artManifestModel.js";

const manifest: VirtualFile = {
  path: "art/manifest.json",
  content: JSON.stringify({
    assets: [
      { asset_id: "concept-bath", path: "assets/locations/cistern/concept-bath.png", entity_ref: "loc:cistern", asset_type: "concept", status: "draft" },
    ],
  }),
};
const cistern: VirtualFile = {
  path: "bible/locations/cistern.md",
  content: [
    "---",
    "id: loc:cistern",
    "title: Cistern",
    "asset_refs:",
    "  - asset_id: concept-bath",
    "    path: assets/locations/cistern/concept-bath.png",
    "---",
    "",
  ].join("\n"),
};

describe("concept art removal", () => {
  it("unlinks the concept image and drops its manifest entry", () => {
    const files = [manifest, cistern];
    const entityKey = indexStoryFiles(files).entitiesById.get("loc:cistern")!.key;
    const result = removeArtImage(files, new Set(), { items: [], reviewFlags: [] }, { entityKey, assetId: "concept-bath", author: "eric" });
    const after = indexStoryFiles(result.files);
    expect(after.entitiesById.get("loc:cistern")!.data.asset_refs ?? []).toEqual([]);
    expect(after.entitiesById.get("art:manifest")?.data.assets ?? JSON.parse(result.files.find((f) => f.path === "art/manifest.json")!.content).assets).toEqual([]);
  });

  it("keeps the file when another entry points at the same path", () => {
    const other: VirtualFile = {
      path: "bible/locations/other.md",
      content: "---\nid: loc:other\ntitle: Other\nasset_refs:\n  - asset_id: shared\n    path: assets/locations/cistern/concept-bath.png\n---\n",
    };
    const index = indexStoryFiles([manifest, cistern]);
    const key = index.entitiesById.get("loc:cistern")!.key;
    expect(isAssetPathUsedElsewhere(index, key, "concept-bath", "assets/locations/cistern/concept-bath.png")).toBe(false);
    const shared = indexStoryFiles([manifest, cistern, other]);
    expect(isAssetPathUsedElsewhere(shared, key, "concept-bath", "assets/locations/cistern/concept-bath.png")).toBe(true);
  });
});
