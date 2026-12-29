
import { describe, expect, it } from "vitest";
import { indexStoryFiles, validateStoryIndex, type VirtualFile } from "../index.js";

const scene = (id: string, title: string) =>
  "---\nid: " + id + "\ntitle: " + title + "\n---\n\nProse.\n";

describe("archived and hidden content", () => {
  it("skips _archive and hidden directories but keeps .notes and .story-editor", () => {
    const files: VirtualFile[] = [
      { path: "drafts/passages/01.md", content: scene("scene:one", "Current") },
      { path: "drafts/passages/_archive/v0.1/01.md", content: scene("scene:one", "Archived") },
      { path: ".cache/02.md", content: scene("scene:two", "Hidden") },
      { path: ".story-editor/reviews.json", content: "{}" },
      {
        path: ".notes/n1.md",
        content: "---\nid: note:n1\nauthor: muse\nstatus: open\nanchors:\n  - entity_id: scene:one\n---\nNote.\n",
      },
    ];
    const index = indexStoryFiles(files);
    expect(index.entitiesById.get("scene:one")?.path).toBe("drafts/passages/01.md");
    expect(index.entitiesByKey.get("scene:one")?.title).toBe("Current");
    expect(index.entitiesById.has("scene:two")).toBe(false);
    expect([...index.files.keys()].some((path) => path.includes("_archive") || path.startsWith(".cache"))).toBe(false);
    expect(index.reviewsFile?.path).toBe(".story-editor/reviews.json");
    expect(index.notes.map((note) => note.id)).toEqual(["note:n1"]);
    expect(validateStoryIndex(index).some((issue) => issue.id.startsWith("duplicate:"))).toBe(false);
  });
});

describe("duplicate entity IDs", () => {
  it("reports both paths and picks the lexicographically first path regardless of input order", () => {
    const a = { path: "drafts/b-copy.md", content: scene("scene:dup", "B") };
    const b = { path: "drafts/a-copy.md", content: scene("scene:dup", "A") };
    for (const files of [[a, b], [b, a]]) {
      const index = indexStoryFiles(files);
      expect(index.entitiesById.get("scene:dup")?.path).toBe("drafts/a-copy.md");
      expect(index.entitiesByKey.get("scene:dup")?.path).toBe("drafts/a-copy.md");
      const duplicate = validateStoryIndex(index).find((issue) => issue.id === "duplicate:scene:dup");
      expect(duplicate?.severity).toBe("error");
      expect(duplicate?.message).toContain("drafts/a-copy.md");
      expect(duplicate?.message).toContain("drafts/b-copy.md");
    }
  });
});
