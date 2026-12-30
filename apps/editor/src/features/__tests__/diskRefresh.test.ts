import { describe, expect, it } from "vitest";
import {
  findDiskOverwrites,
  mergeDiskChanges,
  reloadConflictsFromDisk,
  type StampMap,
} from "../../diskRefresh.js";

const stamp = (lastModified: number, size: number) => ({ lastModified, size });

function stamps(entries: Record<string, [number, number]>): StampMap {
  return new Map(Object.entries(entries).map(([path, [time, size]]) => [path, stamp(time, size)]));
}

const note = ".notes/scene-noon.md";

describe("mergeDiskChanges", () => {
  it("applies a clean external change", () => {
    const result = mergeDiskChanges({
      files: [{ path: note, content: "original" }],
      savedFiles: [{ path: note, content: "original" }],
      dirtyPaths: new Set(),
      baseline: stamps({ [note]: [1, 8] }),
      conflicts: new Set(),
      diskStamps: stamps({ [note]: [2, 20], ".notes/new.md": [2, 3] }),
      diskContents: new Map([[note, "original\nreply from fable"], [".notes/new.md", "new"]]),
    });
    expect(result.files).toContainEqual({ path: note, content: "original\nreply from fable" });
    expect(result.savedFiles).toContainEqual({ path: note, content: "original\nreply from fable" });
    expect(result.files).toContainEqual({ path: ".notes/new.md", content: "new" });
    expect(result.baseline.get(note)).toEqual(stamp(2, 20));
    expect(result.conflicts.size).toBe(0);
  });

  it("flags a dirty file changed on disk as a conflict without overwriting it", () => {
    const result = mergeDiskChanges({
      files: [{ path: note, content: "my edit" }],
      savedFiles: [{ path: note, content: "original" }],
      dirtyPaths: new Set([note]),
      baseline: stamps({ [note]: [1, 8] }),
      conflicts: new Set(),
      diskStamps: stamps({ [note]: [2, 14] }),
      diskContents: new Map([[note, "agent reply"]]),
    });
    expect(result.files).toEqual([{ path: note, content: "my edit" }]);
    expect(result.savedFiles).toEqual([{ path: note, content: "original" }]);
    expect(result.conflicts).toEqual(new Set([note]));
    expect(result.baseline.get(note)).toEqual(stamp(1, 8));
  });

  it("removes files deleted on disk unless they have local edits", () => {
    const clean = mergeDiskChanges({
      files: [{ path: note, content: "a" }, { path: "scenes/keep.md", content: "k" }],
      savedFiles: [{ path: note, content: "a" }, { path: "scenes/keep.md", content: "k" }],
      dirtyPaths: new Set(),
      baseline: stamps({ [note]: [1, 1], "scenes/keep.md": [1, 1] }),
      conflicts: new Set(),
      diskStamps: stamps({ "scenes/keep.md": [1, 1] }),
      diskContents: new Map(),
    });
    expect(clean.files.map((file) => file.path)).toEqual(["scenes/keep.md"]);
    expect(clean.removed).toEqual([note]);

    const dirty = mergeDiskChanges({
      files: [{ path: note, content: "edited" }],
      savedFiles: [{ path: note, content: "a" }],
      dirtyPaths: new Set([note]),
      baseline: stamps({ [note]: [1, 1] }),
      conflicts: new Set(),
      diskStamps: stamps({}),
      diskContents: new Map(),
    });
    expect(dirty.files).toEqual([{ path: note, content: "edited" }]);
    expect(dirty.conflicts).toEqual(new Set([note]));
  });

  it("does not treat a locally created unsaved file as deleted", () => {
    const result = mergeDiskChanges({
      files: [{ path: "characters/new.md", content: "stub" }],
      savedFiles: [],
      dirtyPaths: new Set(["characters/new.md"]),
      baseline: stamps({}),
      conflicts: new Set(),
      diskStamps: stamps({}),
      diskContents: new Map(),
    });
    expect(result.files).toHaveLength(1);
    expect(result.conflicts.size).toBe(0);
  });

  it("clears a conflict once the file is no longer dirty", () => {
    const result = mergeDiskChanges({
      files: [{ path: note, content: "original" }],
      savedFiles: [{ path: note, content: "original" }],
      dirtyPaths: new Set(),
      baseline: stamps({ [note]: [1, 8] }),
      conflicts: new Set([note]),
      diskStamps: stamps({ [note]: [2, 5] }),
      diskContents: new Map([[note, "agent"]]),
    });
    expect(result.files).toEqual([{ path: note, content: "agent" }]);
    expect(result.conflicts.size).toBe(0);
  });
});

describe("reloadConflictsFromDisk", () => {
  it("replaces conflicted local edits with the disk version", () => {
    const result = reloadConflictsFromDisk(
      {
        files: [{ path: note, content: "mine" }, { path: "a.md", content: "a" }],
        savedFiles: [{ path: note, content: "original" }, { path: "a.md", content: "a" }],
        dirtyPaths: new Set([note, "a.md"]),
        baseline: stamps({ [note]: [1, 8] }),
        conflicts: new Set([note]),
      },
      stamps({ [note]: [2, 5] }),
      new Map([[note, "agent"]]),
    );
    expect(result.files).toContainEqual({ path: note, content: "agent" });
    expect(result.dirtyPaths).toEqual(new Set(["a.md"]));
    expect(result.conflicts.size).toBe(0);
  });
});

describe("findDiskOverwrites", () => {
  it("warns when the file on disk is newer than the loaded version", () => {
    const overwrites = findDiskOverwrites(
      new Set([note, "scenes/other.md"]),
      [{ path: note, content: "original" }, { path: "scenes/other.md", content: "x" }],
      stamps({ [note]: [1, 8], "scenes/other.md": [1, 1] }),
      stamps({ [note]: [5, 20], "scenes/other.md": [1, 1] }),
      new Map([[note, "original + agent reply"]]),
    );
    expect(overwrites).toEqual([note]);
  });

  it("does not warn when only the timestamp changed but the content is the loaded one", () => {
    const overwrites = findDiskOverwrites(
      new Set([note]),
      [{ path: note, content: "original" }],
      stamps({ [note]: [1, 8] }),
      stamps({ [note]: [5, 8] }),
      new Map([[note, "original"]]),
    );
    expect(overwrites).toEqual([]);
  });

  it("warns when a loaded file was deleted on disk", () => {
    const overwrites = findDiskOverwrites(
      new Set([note]),
      [{ path: note, content: "original" }],
      stamps({ [note]: [1, 8] }),
      stamps({}),
      new Map(),
    );
    expect(overwrites).toEqual([note]);
  });
});

describe("stale structure after undo", () => {
  const book = "outline/book-ironwater-spine.md";
  const oldBook = "chapter_order:\n- ch:a\n";
  const newBook = "chapter_order:\n- ch:a\n- ch:b\n";

  it("reload from disk restores a clean parent file that undo reverted", () => {
    const result = mergeDiskChanges({
      files: [{ path: book, content: oldBook }],
      savedFiles: [{ path: book, content: newBook }],
      dirtyPaths: new Set(),
      baseline: stamps({ [book]: [2, 30] }),
      conflicts: new Set(),
      diskStamps: stamps({ [book]: [2, 30] }),
      diskContents: new Map([[book, newBook]]),
    });
    expect(result.files).toEqual([{ path: book, content: newBook }]);
    expect(result.applied).toEqual([book]);
  });

  it("live poll restores a clean parent file that undo reverted without re-reading it", () => {
    const result = mergeDiskChanges({
      files: [{ path: book, content: oldBook }, { path: "chapters/b/card.md", content: "b" }],
      savedFiles: [{ path: book, content: newBook }, { path: "chapters/b/card.md", content: "b" }],
      dirtyPaths: new Set(),
      baseline: stamps({ [book]: [2, 30], "chapters/b/card.md": [2, 1] }),
      conflicts: new Set(),
      diskStamps: stamps({ [book]: [2, 30], "chapters/b/card.md": [2, 1] }),
      diskContents: new Map(),
    });
    expect(result.files).toContainEqual({ path: book, content: newBook });
    expect(result.applied).toEqual([book]);
  });

  it("keeps unsaved edits to a parent file whose disk content is unchanged", () => {
    const edited = oldBook + "title: mine\n";
    const result = mergeDiskChanges({
      files: [{ path: book, content: edited }],
      savedFiles: [{ path: book, content: oldBook }],
      dirtyPaths: new Set([book]),
      baseline: stamps({ [book]: [1, 20] }),
      conflicts: new Set(),
      diskStamps: stamps({ [book]: [3, 20] }),
      diskContents: new Map([[book, oldBook]]),
    });
    expect(result.files).toEqual([{ path: book, content: edited }]);
    expect(result.conflicts.size).toBe(0);
  });

  it("drops a clean file that undo brought back after it was deleted on disk", () => {
    const result = mergeDiskChanges({
      files: [{ path: "chapters/gone/card.md", content: "g" }, { path: "chapters/new/card.md", content: "n" }],
      savedFiles: [{ path: "chapters/gone/card.md", content: "g" }],
      dirtyPaths: new Set(["chapters/new/card.md"]),
      baseline: stamps({}),
      conflicts: new Set(),
      diskStamps: stamps({}),
      diskContents: new Map(),
    });
    expect(result.files).toEqual([{ path: "chapters/new/card.md", content: "n" }]);
    expect(result.removed).toEqual(["chapters/gone/card.md"]);
  });
});
