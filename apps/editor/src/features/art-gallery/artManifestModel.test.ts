import { describe, expect, it } from "vitest";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import { createEmptyPendingChanges } from "@storyboard-editor/changes";
import {
  addArtImage,
  collectGalleryImages,
  linkExistingArtAsset,
  listManifestAssets,
  removeArtImage,
} from "./artManifestModel.js";

const files: VirtualFile[] = [
  { path: "outline/series-arc.md", content: "---\nid: series:lantern-rig\nrevision: 1\ntitle: Lantern Rig\n---\n" },
  {
    path: "bible/characters/mira-vance.md",
    content:
      "---\nid: char:mira-vance\nrevision: 1\nname: Mira Vance\nvisual_anchor:\n  variants:\n    - variant_id: char:mira-vance@gown\n      label: Gown\n---\nMira body.\n",
  },
  { path: "bible/characters/orin.md", content: "---\nid: char:orin\nrevision: 1\nname: Orin\n---\n" },
];
const sha = "a".repeat(64);
const dirty = new Set<string>();

function dataOf(list: VirtualFile[], path: string): Record<string, unknown> {
  const entity = indexStoryFiles(list).entitiesByPath.get(path);
  return entity?.data ?? {};
}

describe("art manifest model", () => {
  it("creates the manifest on first use and links the image", () => {
    const added = addArtImage(files, dirty, createEmptyPendingChanges(), {
      entityKey: "char:mira-vance",
      entityRef: "char:mira-vance",
      assetType: "concept",
            path: "assets/characters/mira-vance/concept.png",
      sha256: sha,
      author: "eric",
    });
    expect(added.error).toBeUndefined();
    const manifest = dataOf(added.files, "art/manifest.json");
    expect(manifest.id).toBe("series:lantern-rig");
    expect(manifest.style_bible_path).toBe("art/style-bible.md");
    expect(manifest.assets).toEqual([
      {
        asset_id: "asset:mira-vance-concept",
        entity_ref: "char:mira-vance",
        asset_type: "concept",
        path: "assets/characters/mira-vance/concept.png",
        sha256: sha,
        status: "wip",
      },
    ]);
    const mira = indexStoryFiles(added.files).entitiesByKey.get("char:mira-vance")!;
    expect(mira.data.asset_refs).toEqual([{ asset_id: "asset:mira-vance-concept", path: "assets/characters/mira-vance/concept.png", sha256: sha }]);
    expect(mira.body.trim()).toBe("Mira body.");
    expect(added.dirtyPaths.sort()).toEqual(["art/manifest.json", "bible/characters/mira-vance.md"]);
    expect(added.pending.items.length).toBeGreaterThanOrEqual(2);

    const second = addArtImage(added.files, new Set(added.dirtyPaths), added.pending, {
      entityKey: "char:mira-vance",
      entityRef: "char:mira-vance@gown",
      assetType: "turnaround",
            path: "assets/characters/mira-vance/variant-gown.png",
      sha256: sha,
      fieldPath: ["visual_anchor", "variants", 0, "asset_ref"],
      author: "eric",
    });
    expect(second.assetId).toBe("asset:mira-vance-variant-gown");
    const variants = (dataOf(second.files, "bible/characters/mira-vance.md").visual_anchor as { variants: { asset_ref: unknown }[] }).variants;
    expect(variants[0].asset_ref).toEqual({ asset_id: "asset:mira-vance-variant-gown", path: "assets/characters/mira-vance/variant-gown.png", sha256: sha });
    expect(listManifestAssets(indexStoryFiles(second.files))[1].entity_ref).toBe("char:mira-vance@gown");
    expect(collectGalleryImages(indexStoryFiles(second.files).entitiesByKey.get("char:mira-vance")!, indexStoryFiles(second.files))).toHaveLength(2);

    const linked = linkExistingArtAsset(second.files, new Set(second.dirtyPaths), second.pending, {
      entityKey: "char:orin",
      fieldPath: ["expression_and_voice", "expression_sheet_ref"],
      assetId: "asset:mira-vance-concept",
      author: "eric",
    });
    expect(linked.error).toBeUndefined();
    expect((dataOf(linked.files, "bible/characters/orin.md").expression_and_voice as Record<string, unknown>).expression_sheet_ref).toEqual({
      asset_id: "asset:mira-vance-concept",
      path: "assets/characters/mira-vance/concept.png",
      sha256: sha,
    });
  });

  it("removes links and drops unused manifest entries only", () => {
    let state = addArtImage(files, dirty, createEmptyPendingChanges(), {
      entityKey: "char:mira-vance",
      entityRef: "char:mira-vance",
      assetType: "concept",
            path: "assets/characters/mira-vance/concept.png",
      sha256: sha,
      author: "eric",
    });
    state = addArtImage(state.files, new Set(state.dirtyPaths), state.pending, {
      entityKey: "char:orin",
      entityRef: "char:orin",
      assetType: "concept",
            path: "assets/characters/orin/concept.png",
      sha256: sha,
      author: "eric",
    });
    const shared = linkExistingArtAsset(state.files, new Set(state.dirtyPaths), state.pending, {
      entityKey: "char:mira-vance",
      fieldPath: ["visual_anchor", "variants", 0, "asset_ref"],
      assetId: "asset:orin-concept",
      author: "eric",
    });
    expect(shared.error).toBeUndefined();

    const removedShared = removeArtImage(shared.files, new Set(shared.dirtyPaths), shared.pending, {
      entityKey: "char:mira-vance",
      assetId: "asset:orin-concept",
      author: "eric",
    });
    expect(listManifestAssets(indexStoryFiles(removedShared.files)).map((a) => a.asset_id)).toEqual([
      "asset:mira-vance-concept",
      "asset:orin-concept",
    ]);

    const removedOwn = removeArtImage(removedShared.files, new Set(removedShared.dirtyPaths), removedShared.pending, {
      entityKey: "char:mira-vance",
      assetId: "asset:mira-vance-concept",
      author: "eric",
    });
    expect(listManifestAssets(indexStoryFiles(removedOwn.files)).map((a) => a.asset_id)).toEqual(["asset:orin-concept"]);
    expect(dataOf(removedOwn.files, "bible/characters/mira-vance.md").asset_refs).toEqual([]);
  });
});
