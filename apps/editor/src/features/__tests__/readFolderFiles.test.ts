import { describe, expect, it } from "vitest";
import { readFolderFiles, type FsDirHandle } from "../../folderLoader.js";

interface FakeDir {
  dirs: Map<string, FakeDir>;
  files: Map<string, string>;
}

function createDir(): FakeDir {
  return { dirs: new Map(), files: new Map() };
}

function addFile(root: FakeDir, path: string, content: string) {
  const segments = path.split("/");
  let dir = root;
  for (const segment of segments.slice(0, -1)) {
    if (!dir.dirs.has(segment)) dir.dirs.set(segment, createDir());
    dir = dir.dirs.get(segment)!;
  }
  dir.files.set(segments[segments.length - 1], content);
}

function notFound(name: string) {
  return new DOMException(name + " not found", "NotFoundError");
}

function dirHandle(node: FakeDir, name: string, reads: string[], prefix = ""): FsDirHandle {
  return {
    name,
    kind: "directory",
    async *entries() {
      for (const [childName, child] of node.dirs) yield [childName, dirHandle(child, childName, reads)];
      for (const childName of node.files.keys()) yield [childName, fileHandle(node, childName, reads, prefix)];
    },
    async getDirectoryHandle(childName: string) {
      const child = node.dirs.get(childName);
      if (!child) throw notFound(childName);
      return dirHandle(child, childName, reads, prefix + childName + "/");
    },
    async getFileHandle(childName: string) {
      if (node.dirs.has(childName)) throw new DOMException(childName + " is a directory", "TypeMismatchError");
      if (!node.files.has(childName)) throw notFound(childName);
      return fileHandle(node, childName, reads, prefix);
    },
  };
}

function fileHandle(node: FakeDir, name: string, reads: string[], prefix: string) {
  return {
    name,
    kind: "file" as const,
    async getFile() {
      const content = node.files.get(name)!;
      return {
        lastModified: 42,
        size: content.length,
        text: async () => {
          reads.push(prefix + name);
          return content;
        },
      } as File;
    },
  };
}

describe("readFolderFiles", () => {
  it("reads only the requested files and skips missing ones", async () => {
    const root = createDir();
    addFile(root, "entities/a.md", "A");
    addFile(root, "entities/b.md", "B");
    addFile(root, ".story-editor/pending.json", "{}");
    const reads: string[] = [];
    const handle = { mode: "browser" as const, dirHandle: dirHandle(root, "root", reads) };

    const result = await readFolderFiles(handle, [
      "entities\\a.md",
      ".story-editor/pending.json",
      "entities/missing.md",
      "no-such-dir/x.md",
      "entities",
    ]);

    expect(Array.from(result!.keys()).sort()).toEqual([".story-editor/pending.json", "entities/a.md"]);
    expect(result!.get("entities/a.md")).toEqual({ stamp: { lastModified: 42, size: 1 }, content: "A" });
    expect(result!.get(".story-editor/pending.json")!.content).toBe("{}");
    expect(reads.sort()).toEqual([".story-editor/pending.json", "entities/a.md"]);
  });

  it("can fetch stamps without reading contents", async () => {
    const root = createDir();
    addFile(root, "entities/a.md", "A");
    const reads: string[] = [];
    const handle = { mode: "browser" as const, dirHandle: dirHandle(root, "root", reads) };

    const result = await readFolderFiles(handle, ["entities/a.md"], false);

    expect(result!.get("entities/a.md")!.stamp).toEqual({ lastModified: 42, size: 1 });
    expect(reads).toEqual([]);
  });

  it("returns null for read-only folders", async () => {
    expect(await readFolderFiles({ mode: "readonly" }, ["a.md"])).toBeNull();
  });
});
