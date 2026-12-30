import { describe, expect, it } from "vitest";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import { buildNamedEntry, findDuplicateEntry, slugifyName } from "./createEntryModel.js";

const files: VirtualFile[] = [
  {
    path: "bible/characters/kaelen.md",
    content: "---\nid: char:kaelen\nname: Kaelen\nrole: TBD\ncore_want: TBD\ninternal_flaw: TBD\n---\n",
  },
  {
    path: "bible/tech-and-props/arc-blade.md",
    content: "---\nid: prop:arc-blade\nkind: prop\nname: Arc Blade\n---\n",
  },
];

describe("create entry", () => {
  it("slugifies names", () => {
    expect(slugifyName("  Kaelen  Hagen! ")).toBe("kaelen-hagen");
    expect(slugifyName("Élodie")).toBe("elodie");
    expect(slugifyName("???")).toBe("");
  });

  it("keeps the typed name and refuses duplicates", () => {
    const index = indexStoryFiles(files);
    const created = buildNamedEntry("char", "Mira Sol", "eric", index, files);
    expect(created.sheet?.file.path).toBe("bible/characters/mira-sol.md");
    expect(created.sheet?.data.name).toBe("Mira Sol");
    expect(created.sheet?.data.role).toBe("TBD");
    expect(buildNamedEntry("char", "kaelen", "eric", index, files).error).toMatch(/already exists/);
    expect(buildNamedEntry("mech", "Arc Blade", "eric", index, files).error).toMatch(/already exists/);
    expect(findDuplicateEntry("loc:nowhere", index, files)).toBeNull();
    expect(buildNamedEntry("prop", "Ion Lance", "eric", index, files).sheet?.file.path).toBe("bible/props/ion-lance.md");
    expect(buildNamedEntry("mech", "Iron Warden", "eric", index, files).sheet?.file.path).toBe("bible/tech/iron-warden.md");
  });
});
