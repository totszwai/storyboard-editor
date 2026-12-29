import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildStoryOutline,
  indexStoryFiles,
  parseMarkdownFrontmatter,
  replaceMarkdownFrontmatter,
  resolveSceneProse,
  serializeMarkdownFrontmatter,
  validateStoryIndex,
  type VirtualFile,
} from "../index.js";
import { loadStoryFilesFromDisk } from "../fsLoader.js";

const FIXTURE_DIR = join(process.cwd(), "fixtures", "sample-story");

describe("frontmatter byte-for-byte preservation", () => {
  it("round-trips CRLF and LF markdown bodies without altering a single byte", () => {
    const rawCrlf =
      "---\r\nid: scene:test\r\ntitle: Test\r\n---\r\n\r\nLine 1  \r\n\tLine 2 with unicode \u2014 dash\r\n";
    const parsed = parseMarkdownFrontmatter(rawCrlf);
    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.data?.id).toBe("scene:test");
    expect(serializeMarkdownFrontmatter(parsed.rawFrontmatterBlock, parsed.body)).toBe(rawCrlf);

    const updated = replaceMarkdownFrontmatter("id: scene:test\r\ntitle: Updated", parsed.body, parsed.eol);
    const reparsed = parseMarkdownFrontmatter(updated);
    expect(reparsed.body).toBe(parsed.body);
  });
});

describe("sample-story synthetic fixture", () => {
  it("indexes, orders acts and act-less books, resolves prose, builds reverse refs, and validates cleanly", () => {
    const files = loadStoryFilesFromDisk(FIXTURE_DIR);
    const index = indexStoryFiles(files);
    const issues = validateStoryIndex(index);

    expect(issues).toEqual([]);

    // Outline ordering: book with acts AND book with plain chapter_order
    const outline = buildStoryOutline(index);
    expect(outline.series).toHaveLength(1);
    const [seriesNode] = outline.series;
    expect(seriesNode.books.map((b) => [b.displayNumber, b.bookId])).toEqual([
      [1, "book:low-tide"],
      [2, "book:high-water"],
    ]);

    const lowTide = seriesNode.books[0];
    expect(lowTide.acts).toHaveLength(2);
    expect(lowTide.acts[0].chapters.map((c) => [c.displayNumber, c.chapterId])).toEqual([
      [1, "ch:sluice-gate"],
    ]);
    expect(lowTide.acts[1].chapters.map((c) => [c.displayNumber, c.chapterId])).toEqual([
      [2, "ch:drowned-aqueduct"],
    ]);
    expect(lowTide.acts[0].chapters[0].draftGenerated).toBe(true);
    expect(lowTide.acts[0].chapters[0].scenes.map((s) => [s.displayNumber, s.sceneId])).toEqual([
      [1, "scene:overflow-grate"],
      [2, "scene:valve-room"],
    ]);

    const highWater = seriesNode.books[1];
    expect(highWater.acts).toHaveLength(0);
    expect(highWater.chapters.map((c) => [c.displayNumber, c.chapterId])).toEqual([
      [1, "ch:dry-dock"],
    ]);

    // Unplaced passage detection
    expect(outline.unplacedScenes.map((s) => s.id)).toEqual(["scene:pier-ambush"]);

    // Reverse reference index
    const miraRefs = index.reverseRefs.get("char:mira-vance") ?? [];
    expect(miraRefs.some((edge) => edge.fromId === "scene:overflow-grate")).toBe(true);
    expect(miraRefs.some((edge) => edge.fromId === "scene:pier-ambush")).toBe(true);

    // Prose resolution (inline body + external prose_file + narration)
    const overflow = index.entitiesById.get("scene:overflow-grate")!;
    const overflowProse = resolveSceneProse(overflow, index);
    expect(overflowProse.missing).toBe(false);
    expect(overflowProse.prose).toContain("trailing spaces preserved   ");
    expect(overflowProse.narration?.narratorVoice).toBe("voice:narrator");
    expect(overflowProse.narration?.castVoices).toEqual([
      { char: "char:mira-vance", voice: "voice:mira-vance" },
    ]);

    const valve = index.entitiesById.get("scene:valve-room")!;
    const valveProse = resolveSceneProse(valve, index);
    expect(valveProse.missing).toBe(false);
    expect(valveProse.sourcePath).toBe("drafts/passages/valve-room.md");
    expect(valveProse.prose).toContain("Steam hissed");

    // Shared .notes/*.md indexing
    expect(index.notes).toHaveLength(1);
    expect(index.openNoteCountByEntityId.get("scene:overflow-grate")).toBe(1);
  });
});

describe("graph and schema validations", () => {
  it("flags dangling IDs, duplicate scene_order, chapter_id mismatch, missing prose_file, undeclared @variant, and positional ch:01-01 IDs", () => {
    const baseFiles = loadStoryFilesFromDisk(FIXTURE_DIR);
    const mutated: VirtualFile[] = baseFiles.map((f) => {
      if (f.path === "chapters/drowned-aqueduct/card.md") {
        // Put scene:overflow-grate into a second chapter's scene_order
        return {
          ...f,
          content: f.content.replace("scene_order: []", "scene_order:\n  - scene:overflow-grate"),
        };
      }
      if (f.path === "chapters/sluice-gate/scenes/overflow-grate.md") {
        // Add an undeclared @variant and a dangling ID
        return {
          ...f,
          content: f.content.replace(
            "char:mira-vance@workwear",
            "char:mira-vance@unknown-outfit\n    - char:ghost-person",
          ),
        };
      }
      if (f.path === "chapters/sluice-gate/scenes/valve-room.md") {
        // Break prose_file and mismatch chapter_id
        return {
          ...f,
          content: f.content
            .replace("drafts/passages/valve-room.md", "drafts/passages/does-not-exist.md")
            .replace("chapter_id: ch:sluice-gate", "chapter_id: ch:dry-dock"),
        };
      }
      return f;
    });

    // Add a legacy positional chapter ID (loaded by tolerant indexer, flagged by v0.2.2 schema)
    mutated.push({
      path: "chapters/01-01/card.md",
      content: [
        "---",
        "id: ch:01-01",
        "revision: 1",
        'updated_at: "2026-12-28T22:00:00-05:00"',
        'updated_by: "agent:storyteller"',
        "book_id: book:high-water",
        'title: "Legacy Positional Chapter"',
        "status: outline",
        "scene_order: []",
        "---",
        "",
      ].join("\n"),
    });

    const index = indexStoryFiles(mutated);
    expect(index.entitiesById.has("ch:01-01")).toBe(true);

    const issues = validateStoryIndex(index);
    const messages = issues.map((i) => i.message);

    expect(messages.some((m) => m.includes('Dangling reference "char:ghost-person"'))).toBe(true);
    expect(messages.some((m) => m.includes('Undeclared variant "char:mira-vance@unknown-outfit"'))).toBe(true);
    expect(messages.some((m) => m.includes('appears in multiple chapters'))).toBe(true);
    expect(messages.some((m) => m.includes('not in ch:dry-dock.scene_order'))).toBe(true);
    expect(messages.some((m) => m.includes('Missing prose_file "drafts/passages/does-not-exist.md"'))).toBe(true);
    expect(issues.some((i) => i.entityId === "ch:01-01" && i.source === "schema")).toBe(true);
  });
});
