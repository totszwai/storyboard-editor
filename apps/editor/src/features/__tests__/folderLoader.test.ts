import { describe, expect, it } from "vitest";
import { readFolderFiles, type FsDirHandle } from "../../folderLoader.js";

/** In-memory folder: nested maps of name -> content string or subfolder. */
function fakeFolder(tree: Record<string, string | Record<string, string>>): FsDirHandle {
  const makeDir = (name: string, node: Record<string, string | Record<string, string>>): FsDirHandle =>
    ({
      name,
      kind: "directory",
      entries: async function* () {},
      getDirectoryHandle: async (child: string) => {
        const sub = node[child];
        if (typeof sub !== "object") throw new Error("NotFoundError");
        return makeDir(child, sub);
      },
      getFileHandle: async (child: string) => {
        const content = node[child];
        if (typeof content !== "string") throw new Error("NotFoundError");
        return {
          name: child,
          kind: "file",
          getFile: async () => ({
            lastModified: 42,
            size: content.length,
            text: async () => content,
          }),
        };
      },
    }) as unknown as FsDirHandle;
  return makeDir("story", tree);
}

describe("readFolderFiles", () => {
  it("reads only the named files and skips missing ones", async () => {
    const handle = {
      mode: "browser" as const,
      dirHandle: fakeFolder({
        "scene.md": "scene",
        ".notes": { "note.md": "note" },
        "other.md": "untouched",
      }),
    };

    const scan = await readFolderFiles(handle, ["scene.md", ".notes/note.md", "gone.md"]);

    expect(scan?.stamps.get("scene.md")).toEqual({ lastModified: 42, size: 5 });
    expect(scan?.contents.get(".notes/note.md")).toBe("note");
    expect(scan?.stamps.has("gone.md")).toBe(false);
    expect(scan?.stamps.has("other.md")).toBe(false);
  });

  it("stamps without reading when shouldRead rejects", async () => {
    const handle = {
      mode: "browser" as const,
      dirHandle: fakeFolder({ "scene.md": "scene" }),
    };

    const scan = await readFolderFiles(handle, ["scene.md"], () => false);

    expect(scan?.stamps.has("scene.md")).toBe(true);
    expect(scan?.contents.size).toBe(0);
  });
});
