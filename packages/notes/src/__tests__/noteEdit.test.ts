import { describe, expect, it } from "vitest";
import { createNote, editNoteBody, parseNoteFile, readNoteHistory, replyToNote } from "../index.js";

function makeNote(author = "eric") {
  return createNote({
    title: "Bath scene",
    author,
    kind: "review",
    anchors: [{ entity_id: "scene:sluice-gate" }],
    body: "Original text.",
    createdAt: "2026-12-30T10:00:00.000Z",
  }).note;
}

describe("editNoteBody", () => {
  it("replaces the body and keeps the previous text in history", () => {
    const note = makeNote();
    const edited = editNoteBody(note, { author: "eric", body: "New text.", editedAt: "2026-12-31T12:00:00.000Z" }).note;
    expect(edited.body.trim()).toBe("New text.");

    const reparsed = parseNoteFile({ path: edited.path, content: edited.rawContent }).note!;
    expect(reparsed.body.trim()).toBe("New text.");
    expect(readNoteHistory(reparsed)).toEqual([
      { text: "Original text.", edited_at: "2026-12-31T12:00:00.000Z", edited_by: "eric" },
    ]);

    const again = editNoteBody(reparsed, { author: "eric", body: "Third text.", editedAt: "2026-12-31T13:00:00.000Z" }).note;
    expect(readNoteHistory(again).map((entry) => entry.text)).toEqual(["Original text.", "New text."]);
  });

  it("loads old notes without history and keeps history through replies", () => {
    const note = makeNote();
    expect(readNoteHistory(note)).toEqual([]);
    const edited = editNoteBody(note, { author: "eric", body: "New text." }).note;
    const replied = replyToNote(edited, { author: "fable", body: "Thanks." }).note;
    expect(readNoteHistory(replied)).toHaveLength(1);
  });

  it("rejects edits by anyone but the author and empty text", () => {
    const note = makeNote("fable");
    expect(() => editNoteBody(note, { author: "eric", body: "Nope" })).toThrow(/author/);
    expect(() => editNoteBody(note, { author: "fable", body: "  " })).toThrow(/empty/);
  });
});
