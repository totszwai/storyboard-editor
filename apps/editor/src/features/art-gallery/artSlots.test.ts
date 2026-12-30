import { describe, expect, it } from "vitest";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import { createEmptyPendingChanges } from "@storyboard-editor/changes";
import { createSchemaValidator } from "@storyboard-editor/schema";
import { addArtImage, archiveAndRemoveArtImage, listManifestAssets, setSlotImage } from "./artManifestModel.js";
import { buildArtSections, isArchivedAssetPath } from "./artSlots.js";
import { archiveTimestamp, conceptBaseName } from "../assets/artFileOps.js";

const folder = "assets/characters/mira-vance";
const files: VirtualFile[] = [
  { path: "outline/series-arc.md", content: "---\nid: series:lantern-rig\nrevision: 1\ntitle: Lantern Rig\n---\n" },
  {
    path: "bible/characters/mira-vance.md",
    content:
      "---\nid: char:mira-vance\nrevision: 1\nname: Mira Vance\nexpression_and_voice:\n  mask_vs_real: mask\n  speech_rhythm_shift: none\n---\n",
  },
  { path: "bible/characters/orin.md", content: "---\nid: char:orin\nrevision: 1\nname: Orin\n---\n" },
];

function miraOf(list: VirtualFile[]) {
  return indexStoryFiles(list).entitiesByKey.get("char:mira-vance")!;
}

describe("reference and concept art", () => {
  it("names archives by local time and concept files by the original name", () => {
    expect(archiveTimestamp(new Date(2026, 11, 30, 7, 5, 9))).toBe("20261230070509");
    expect(conceptBaseName("Night Market (2).PNG")).toBe("concept-night-market-2");
    expect(conceptBaseName("concept-alley.jpg")).toBe("concept-alley");
    expect(isArchivedAssetPath(folder + "/turnaround-20261230130509.png")).toBe(true);
    expect(isArchivedAssetPath(folder + "/turnaround-20261230130509-2.jpg")).toBe(true);
    expect(isArchivedAssetPath(folder + "/turnaround.png")).toBe(false);
    expect(isArchivedAssetPath(folder + "/concept-2026.png")).toBe(false);
  });

  it("sorts folder and linked images into slots and concept art, hiding archives", () => {
    const added = addArtImage(files, new Set(), createEmptyPendingChanges(), {
      entityKey: "char:mira-vance",
      entityRef: "char:mira-vance",
      assetType: "concept",
      path: folder + "/concept-alley.png",
      author: "eric",
    });
    const index = indexStoryFiles(added.files);
    const sections = buildArtSections(miraOf(added.files), index, [
      folder + "/portraits.jpg",
      folder + "/mira-vance-turnaround.png",
      folder + "/turnaround-20261230120000.png",
      folder + "/sketch.png",
    ], folder);
    expect(sections.reference.map((entry) => [entry.slot.base, entry.image?.path ?? null])).toEqual([
      ["portraits", folder + "/portraits.jpg"],
      ["turnaround", folder + "/mira-vance-turnaround.png"],
      ["expressions", null],
      ["key-art", null],
      ["color-script", null],
    ]);
    expect(sections.concepts.map((image) => image.path).sort()).toEqual([folder + "/concept-alley.png", folder + "/sketch.png"]);
  });

  it("keeps the asset id on replace, updates every ref, and syncs the expression sheet", () => {
    const first = setSlotImage(files, new Set(), createEmptyPendingChanges(), {
      entityKey: "char:mira-vance",
      entityRef: "char:mira-vance",
      assetType: "expression-sheet",
      path: folder + "/expressions.png",
      author: "eric",
    });
    expect(first.error).toBeUndefined();
    const assetId = first.assetId!;
    const voice = miraOf(first.files).data.expression_and_voice as Record<string, unknown>;
    expect(voice.expression_sheet_ref).toEqual({ asset_id: assetId, path: folder + "/expressions.png" });
    expect(miraOf(first.files).data.asset_refs).toBeUndefined();

    const shared = addArtImage(first.files, new Set(first.dirtyPaths), first.pending, {
      entityKey: "char:orin",
      entityRef: "char:orin",
      assetType: "concept",
      path: folder + "/expressions.png",
      author: "eric",
    });
    // Point Orin's ref at Mira's expression asset to simulate a shared link.
    const orin = indexStoryFiles(shared.files).entitiesByKey.get("char:orin")!;
    const orinFiles = shared.files.map((file) =>
      file.path === orin.path
        ? { ...file, content: file.content.replace(/asset_id: [^\n]+/, "asset_id: " + assetId) }
        : file,
    );

    const replaced = setSlotImage(orinFiles, new Set(shared.dirtyPaths), shared.pending, {
      entityKey: "char:mira-vance",
      entityRef: "char:mira-vance",
      assetType: "expression-sheet",
      currentAssetId: assetId,
      path: folder + "/expressions.jpg",
      author: "eric",
    });
    expect(replaced.assetId).toBe(assetId);
    expect(listManifestAssets(indexStoryFiles(replaced.files)).find((asset) => asset.asset_id === assetId)?.path).toBe(
      folder + "/expressions.jpg",
    );
    const replacedVoice = miraOf(replaced.files).data.expression_and_voice as Record<string, { path: string }>;
    expect(replacedVoice.expression_sheet_ref.path).toBe(folder + "/expressions.jpg");
    const orinRefs = indexStoryFiles(replaced.files).entitiesByKey.get("char:orin")!.data.asset_refs as { path: string }[];
    expect(orinRefs[0].path).toBe(folder + "/expressions.jpg");

    const removed = archiveAndRemoveArtImage(replaced.files, new Set(replaced.dirtyPaths), replaced.pending, {
      entityKey: "char:mira-vance",
      assetId,
      path: folder + "/expressions.jpg",
      archivedPath: folder + "/expressions-20261230130000.jpg",
      author: "eric",
    });
    const afterVoice = miraOf(removed.files).data.expression_and_voice as Record<string, unknown>;
    expect(afterVoice.expression_sheet_ref).toBeUndefined();
    const orinAfter = indexStoryFiles(removed.files).entitiesByKey.get("char:orin")!.data.asset_refs as { path: string }[];
    expect(orinAfter[0].path).toBe(folder + "/expressions-20261230130000.jpg");
  });

  it("accepts manifest entries with or without sha256 and the portraits type", () => {
    const manifest = (asset: string) =>
      "{\n  \"id\": \"series:lantern-rig\",\n  \"revision\": 1, \"updated_at\": \"2026-12-30T00:00:00Z\", \"updated_by\": \"eric\",\n  \"style_bible_path\": \"art/style-bible.md\",\n  \"assets\": [" + asset + "]\n}\n";
    const base = "\"asset_id\": \"asset:mira-portraits\", \"entity_ref\": \"char:mira-vance\", \"asset_type\": \"portraits\", \"path\": \"assets/characters/mira-vance/portraits.png\", \"status\": \"wip\"";
    for (const asset of ["{" + base + "}", "{" + base + ", \"sha256\": \"" + "a".repeat(64) + "\"}"]) {
      const entity = indexStoryFiles([{ path: "art/manifest.json", content: manifest(asset) }]).entitiesByPath.get("art/manifest.json")!;
      expect(createSchemaValidator().validate("art-manifest", entity.data)).toEqual([]);
    }
  });
});
