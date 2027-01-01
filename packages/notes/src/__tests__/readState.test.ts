import { describe, expect, it } from "vitest";
import { indexStoryFiles, type NoteEntity, type VirtualFile } from "@storyboard-editor/repo";
import {
  createNote,
  getNoteReadBy,
  isNoteReadBy,
  markNoteRead,
  markNoteUnread,
  clearReadByForEditedNoteBodies,
  notePreview,
  parseNoteFile,
  replyToNote,
  shouldCollapseNote,
  isNoteReadOrResolved,
  setNoteStatus,
  validateNoteFrontmatter,
} from "../index.js";

function makeNote(readBy?: string[]): NoteEntity {
  const created = createNote({
    title: "pacing",
    author: "fable",
    kind: "review",
    anchors: [{ entity_id: "scene:a" }],
    body: "The patrol spotlight sweep feels slow before she cuts power.",
  });
  const file: VirtualFile = readBy
    ? { path: created.file.path, content: created.file.content.replace("status: open\n", `status: open\nread_by:\n${readBy.map((r) => `  - ${r}\n`).join("")}`) }
    : created.file;
  const parsed = parseNoteFile(file);
  expect(parsed.issues).toEqual([]);
  return parsed.note!;
}

describe("note read state", () => {
  it("treats notes without read_by as unread and round-trips read_by", () => {
    const note = makeNote();
    expect(getNoteReadBy(note)).toEqual([]);
    const read = markNoteRead(note, "eric")!;
    expect(read.file.content).toContain("read_by:");
    const reparsed = parseNoteFile(read.file).note!;
    expect(getNoteReadBy(reparsed)).toEqual(["eric"]);
    expect(validateNoteFrontmatter(reparsed.data)).toEqual([]);
    expect(markNoteRead(reparsed, "eric")).toBeNull();

    const withFable = markNoteRead(reparsed, "fable")!;
    const unread = markNoteUnread(withFable.note, "eric")!;
    expect(getNoteReadBy(unread.note)).toEqual(["fable"]);
    const none = markNoteUnread(unread.note, "fable")!;
    expect(none.file.content).not.toContain("read_by");
  });

  it("is visible through the repo index used by the MCP", () => {
    const read = markNoteRead(makeNote(), "eric")!;
    const index = indexStoryFiles([read.file]);
    expect(index.notes[0].data.read_by).toEqual(["eric"]);
  });

  it("makes a note unread for others when a reply is added, keeping the replier", () => {
    const note = makeNote(["eric", "fable"]);
    const replied = replyToNote(note, { author: "fable", body: "Agreed." });
    expect(getNoteReadBy(replied.note)).toEqual(["fable"]);
    expect(parseNoteFile(replied.file).note!.data.read_by).toEqual(["fable"]);

    const other = replyToNote(makeNote(["eric"]), { author: "arty", body: "Hm." });
    expect(other.file.content).not.toContain("read_by");
    expect(isNoteReadBy(other.note, "eric")).toBe(false);
  });

  it("collapses read and resolved notes unless expanded", () => {
    const note = makeNote(["eric"]);
    expect(shouldCollapseNote(note, "eric", false)).toBe(true);
    expect(shouldCollapseNote(note, "eric", true)).toBe(false);
    expect(shouldCollapseNote(note, "fable", false)).toBe(false);
    expect(shouldCollapseNote(makeNote(), "eric", false)).toBe(false);

    const resolved: NoteEntity = { ...makeNote(), status: "resolved" };
    expect(shouldCollapseNote(resolved, "eric", false)).toBe(true);
    expect(shouldCollapseNote(resolved, "fable", false)).toBe(true);
    expect(shouldCollapseNote(resolved, "eric", true)).toBe(false);
    const rejected: NoteEntity = {
      ...resolved,
      kind: "suggestion",
      data: { ...resolved.data, resolution: "rejected" },
    };
    expect(shouldCollapseNote(rejected, "eric", false)).toBe(true);
    expect(shouldCollapseNote({ ...resolved, status: "open" }, "eric", false)).toBe(false);
  });

  it("previews the first few words", () => {
    expect(notePreview("one two  three\nfour", 3)).toBe("one two three…");
    expect(notePreview("short note", 8)).toBe("short note");
  });
});

describe("note body edits", () => {
  it("clears read_by when a note body changes on disk, but not on frontmatter-only changes", () => {
    const read = markNoteRead(makeNote(), "eric")!;
    const edited = { path: read.file.path, content: read.file.content.replace("feels slow", "drags") };
    const updates = clearReadByForEditedNoteBodies([read.file], [edited]);
    expect(updates).toHaveLength(1);
    expect(updates[0].content).not.toContain("read_by");
    expect(updates[0].content).toContain("drags");

    const replied = replyToNote(read.note, { author: "eric", body: "ok" });
    expect(clearReadByForEditedNoteBodies([read.file], [replied.file])).toEqual([]);
  });
});

describe("resolved notes count as read", () => {
  it("treats resolved notes as read for the unread count", () => {
    expect(isNoteReadOrResolved(makeNote(), "eric")).toBe(false);
    expect(isNoteReadOrResolved(makeNote(["eric"]), "eric")).toBe(true);
    expect(isNoteReadOrResolved({ ...makeNote(), status: "resolved" }, "eric")).toBe(true);
    expect(isNoteReadOrResolved({ ...makeNote(), status: "wontfix" }, "eric")).toBe(false);
  });

  it("marks a replied or resolved note read for the actor in the same write", () => {
    const replied = replyToNote(makeNote(), { author: "eric", body: "Seen." }).note;
    expect(getNoteReadBy(markNoteRead(replied, "eric")?.note ?? replied)).toContain("eric");
    const resolved = setNoteStatus(makeNote(), "resolved").note;
    const marked = markNoteRead(resolved, "eric");
    expect(marked && getNoteReadBy(parseNoteFile(marked.file).note!)).toEqual(["eric"]);
  });
});
