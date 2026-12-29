import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator } from "@storyboard-editor/schema";
import { loadStoryFilesFromDisk } from "../fsLoader.js";
import { indexStoryFiles } from "../indexer.js";
import { parseMarkdownFrontmatter } from "../frontmatter.js";
import { applyEntityEdit, updateMarkdownFrontmatter } from "../writer.js";
import { moveChapter, moveScene, reorderBookInSeries } from "../reorder.js";
import { validateStoryIndex } from "../validate.js";
import type { VirtualFile } from "../types.js";

const FIXTURE_DIR = resolve(process.cwd(), "fixtures/sample-story");

function mergeFiles(base: VirtualFile[], updates: VirtualFile[]): VirtualFile[] {
  const map = new Map(base.map((f) => [f.path, f]));
  for (const u of updates) map.set(u.path, u);
  return Array.from(map.values());
}

describe("Phase 2 editing, reordering, and draft generation", () => {
  it("preserves markdown prose body byte-for-byte and YAML comments on frontmatter edit", () => {
    const raw =
      "---\r\n# keep this comment\r\nid: scene:test-one\r\ntitle: Original\r\nrevision: 2\r\n---\r\n" +
      "\r\nFirst paragraph with trailing spaces   \r\n\r\nSecond line — em-dash & UTF-8!\r\n";
    const originalBody = parseMarkdownFrontmatter(raw).body;

    const updated = updateMarkdownFrontmatter(raw, {
      id: "scene:test-one",
      title: "Updated Title",
      revision: 3,
      updated_by: "eric",
      last_reviewed_revision: 1, // deprecated: must NOT be written
    });

    const reparsed = parseMarkdownFrontmatter(updated);
    expect(reparsed.body).toBe(originalBody);
    expect(updated).toContain("# keep this comment");
    expect(reparsed.data?.title).toBe("Updated Title");
    expect(reparsed.data?.revision).toBe(3);
    expect(reparsed.data?.last_reviewed_revision).toBeUndefined();
  });

  it("bumps revision, updated_at, updated_by and strips deprecated review fields on applyEntityEdit", () => {
    const files = loadStoryFilesFromDisk(FIXTURE_DIR);
    const index = indexStoryFiles(files);
    const scene = index.entitiesById.get("scene:overflow-grate")!;
    const beforeBody = scene.body;
    const beforeRev = (scene.data.revision as number) ?? 0;

    const res = applyEntityEdit(
      scene,
      { ...scene.data, title: "Overflow Grate (Edited)", last_reviewed_by: "old-agent" },
      { author: "eric", nowIso: "2026-12-29T06:00:00.000Z" },
    );

    expect(res.baseRevision).toBe(beforeRev);
    expect(res.newRevision).toBe(beforeRev + 1);
    expect(res.nextData.updated_by).toBe("eric");
    expect(res.nextData.updated_at).toBe("2026-12-29T06:00:00.000Z");
    expect(res.nextData.last_reviewed_by).toBeUndefined();

    const parsed = parseMarkdownFrontmatter(res.file.content);
    expect(parsed.body).toBe(beforeBody);
  });

  it("reorders scenes within a chapter touching only chapter scene_order and regenerating draft.md", () => {
    const files = loadStoryFilesFromDisk(FIXTURE_DIR);
    const index = indexStoryFiles(files);
    const result = moveScene(index, {
      sceneId: "scene:valve-room",
      toChapterId: "ch:sluice-gate",
      toIndex: 0,
      author: "eric",
      nowIso: "2026-12-29T06:05:00.000Z",
    });

    const paths = result.updatedFiles.map((f) => f.path).sort();
    expect(paths).toEqual([
      "chapters/sluice-gate/card.md",
      "chapters/sluice-gate/draft.md",
    ]);
    expect(result.reviewFlags).toEqual([]);

    const nextIndex = indexStoryFiles(mergeFiles(files, result.updatedFiles));
    const chapter = nextIndex.entitiesById.get("ch:sluice-gate")!;
    expect(chapter.data.scene_order).toEqual(["scene:valve-room", "scene:overflow-grate"]);
    expect(chapter.data.draft_generated).toBe(true);

    const draft = nextIndex.files.get("chapters/sluice-gate/draft.md")!;
    expect(draft.content).toContain("GENERATED — do not edit. Source scenes: scene:valve-room, scene:overflow-grate");
    expect(validateStoryIndex(nextIndex).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("moves a scene across chapters, updates both scene_orders + chapter_id, regenerates both drafts, and emits review_flags", () => {
    const files = loadStoryFilesFromDisk(FIXTURE_DIR);
    const index = indexStoryFiles(files);
    const beforeSceneBody = index.entitiesById.get("scene:overflow-grate")!.body;

    const result = moveScene(index, {
      sceneId: "scene:overflow-grate",
      toChapterId: "ch:drowned-aqueduct",
      toIndex: 0,
      author: "eric",
      nowIso: "2026-12-29T06:10:00.000Z",
    });

    expect(result.reviewFlags).toEqual([
      "state-diff-review:ch:sluice-gate",
      "state-diff-review:ch:drowned-aqueduct",
    ]);
    expect(result.move).toMatchObject({
      op: "move",
      entity_id: "scene:overflow-grate",
      from_parent: "ch:sluice-gate",
      to_parent: "ch:drowned-aqueduct",
      from_index: 0,
      to_index: 0,
    });

    const nextIndex = indexStoryFiles(mergeFiles(files, result.updatedFiles));
    expect(nextIndex.entitiesById.get("ch:sluice-gate")!.data.scene_order).toEqual(["scene:valve-room"]);
    expect(nextIndex.entitiesById.get("ch:drowned-aqueduct")!.data.scene_order).toEqual(["scene:overflow-grate"]);
    expect(nextIndex.entitiesById.get("scene:overflow-grate")!.data.chapter_id).toBe("ch:drowned-aqueduct");
    expect(nextIndex.entitiesById.get("scene:overflow-grate")!.body).toBe(beforeSceneBody);
    expect(nextIndex.files.get("chapters/drowned-aqueduct/draft.md")!.content).toContain(
      "Source scenes: scene:overflow-grate",
    );

    const validator = createSchemaValidator();
    const csErrors = validator.validate("change-set", {
      id: "cs:cross-move",
      repo_slug: "sample-story",
      created_at: "2026-12-29T06:10:00.000Z",
      author: "eric",
      notify: ["fable"],
      changes: [result.move],
      review_flags: result.reviewFlags,
    });
    expect(csErrors).toEqual([]);
    expect(validateStoryIndex(nextIndex).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("moves a scene to Unplaced and back from Unplaced cleanly", () => {
    const files = loadStoryFilesFromDisk(FIXTURE_DIR);
    const index = indexStoryFiles(files);

    // Move placed -> unplaced
    const toUnplaced = moveScene(index, {
      sceneId: "scene:overflow-grate",
      toChapterId: "unplaced",
      toIndex: 0,
      author: "eric",
      nowIso: "2026-12-29T06:15:00.000Z",
    });
    expect(toUnplaced.reviewFlags).toEqual(["state-diff-review:ch:sluice-gate"]);
    const midFiles = mergeFiles(files, toUnplaced.updatedFiles);
    const midIndex = indexStoryFiles(midFiles);
    expect(midIndex.entitiesById.get("scene:overflow-grate")!.data.chapter_id).toBeUndefined();
    expect(midIndex.entitiesById.get("ch:sluice-gate")!.data.scene_order).toEqual(["scene:valve-room"]);

    // Move unplaced -> placed
    const fromUnplaced = moveScene(midIndex, {
      sceneId: "scene:pier-ambush",
      toChapterId: "ch:drowned-aqueduct",
      toIndex: 0,
      author: "eric",
      nowIso: "2026-12-29T06:16:00.000Z",
    });
    expect(fromUnplaced.move.from_parent).toBe("unplaced");
    expect(fromUnplaced.move.to_parent).toBe("ch:drowned-aqueduct");
    expect(fromUnplaced.reviewFlags).toEqual(["state-diff-review:ch:drowned-aqueduct"]);

    const finalIndex = indexStoryFiles(mergeFiles(midFiles, fromUnplaced.updatedFiles));
    expect(finalIndex.entitiesById.get("scene:pier-ambush")!.data.chapter_id).toBe("ch:drowned-aqueduct");
    expect(finalIndex.entitiesById.get("ch:drowned-aqueduct")!.data.scene_order).toEqual(["scene:pier-ambush"]);
    expect(validateStoryIndex(finalIndex).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("reorders chapters within an act, across acts, in act-less books, and reorders books in series", () => {
    const files = loadStoryFilesFromDisk(FIXTURE_DIR);
    const index = indexStoryFiles(files);

    // Reorder books in series
    const bookReorder = reorderBookInSeries(index, {
      seriesId: "series:lantern-rig",
      bookId: "book:high-water",
      toIndex: 0,
      author: "eric",
      nowIso: "2026-12-29T06:20:00.000Z",
    });
    const afterBook = indexStoryFiles(mergeFiles(files, bookReorder.updatedFiles));
    expect(afterBook.entitiesById.get("series:lantern-rig")!.data.book_order).toEqual([
      "book:high-water",
      "book:low-tide",
    ]);

    // Move chapter across acts in book:low-tide (which has acts)
    const chCrossAct = moveChapter(afterBook, {
      chapterId: "ch:sluice-gate",
      toBookId: "book:low-tide",
      toActId: "act:beneath-the-pier",
      toIndex: 1,
      author: "eric",
      nowIso: "2026-12-29T06:21:00.000Z",
    });
    const afterActMove = indexStoryFiles(mergeFiles(Array.from(afterBook.files.values()), chCrossAct.updatedFiles));
    const lowTide = afterActMove.entitiesById.get("book:low-tide")!;
    const acts = lowTide.data.acts as Array<{ id: string; chapter_order: string[] }>;
    expect(acts[0].chapter_order).toEqual([]);
    expect(acts[1].chapter_order).toEqual(["ch:drowned-aqueduct", "ch:sluice-gate"]);
    expect(lowTide.data.chapter_order).toBeUndefined();
    expect(afterActMove.entitiesById.get("ch:sluice-gate")!.data.act_id).toBe("act:beneath-the-pier");

    // Move chapter into act-less book:high-water (uses top-level chapter_order)
    const chToActless = moveChapter(afterActMove, {
      chapterId: "ch:sluice-gate",
      toBookId: "book:high-water",
      toIndex: 0,
      author: "eric",
      nowIso: "2026-12-29T06:22:00.000Z",
    });
    const afterActless = indexStoryFiles(
      mergeFiles(Array.from(afterActMove.files.values()), chToActless.updatedFiles),
    );
    expect(afterActless.entitiesById.get("book:high-water")!.data.chapter_order).toEqual([
      "ch:sluice-gate",
      "ch:dry-dock",
    ]);
    expect(afterActless.entitiesById.get("ch:sluice-gate")!.data.book_id).toBe("book:high-water");
    expect(afterActless.entitiesById.get("ch:sluice-gate")!.data.act_id).toBeUndefined();
    expect(validateStoryIndex(afterActless).filter((i) => i.severity === "error")).toEqual([]);
  });
});
