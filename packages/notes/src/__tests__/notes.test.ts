import { describe, expect, it } from "vitest";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import {
  buildNoteSlug,
  createNote,
  parseNoteFile,
  reanchorNotesForEntityData,
  replyToNote,
  resolveNoteAnchors,
  setNoteStatus,
  validateNoteFrontmatter,
} from "../index.js";

function makeSyntheticRepoFiles(): VirtualFile[] {
  return [
    {
      path: "chapters/harbor/scene-01.md",
      content: [
        "---",
        "id: scene:sluice-gate",
        "title: Sluice Gate",
        "chapter_id: ch:harbor-watch",
        "beats:",
        "  - Mira checks the pressure gauge",
        "  - She kept one hand on the brass release",
        "  - The alarm bell rings across the dock",
        "revision: 2",
        "---",
        "",
        "Rain hammered the iron catwalk. She kept one hand on the brass release while watching the waterline rise.",
        "",
      ].join("\n"),
    },
    {
      path: "chapters/harbor/scene-02.md",
      content: [
        "---",
        "id: scene:dock-escape",
        "title: Dock Escape",
        "prose_file: drafts/dock-escape.md",
        "revision: 1",
        "---",
        "",
      ].join("\n"),
    },
    {
      path: "chapters/harbor/drafts/dock-escape.md",
      content: "Engines roared in the fog. Mira vaulted the bulkhead and cut the moorings.\n",
    },
  ];
}

describe("@storyboard-editor/notes", () => {
  it("generates date-prefixed collision-safe slugs", () => {
    const date = new Date("2026-12-29T12:00:00Z");
    const first = buildNoteSlug("Mira's Motive?!", [], date);
    expect(first).toBe("20261229-mira-s-motive");

    const second = buildNoteSlug("Mira's Motive?!", [`note:${first}`], date);
    expect(second).toBe("20261229-mira-s-motive-2");

    const third = buildNoteSlug(
      "Mira's Motive?!",
      [`.notes/${first}.md`, `note:${second}`],
      date,
    );
    expect(third).toBe("20261229-mira-s-motive-3");
  });

  it("round-trips parse/serialize with byte-for-byte body preservation and schema validity", () => {
    const exactBody = "\r\nLine 1 with trailing spaces   \r\n\r\n— em-dash & 日本語\r\n";
    const initialRaw =
      [
        "---",
        "id: note:20261229-mira-motive",
        "author: fable",
        "created_at: 2026-12-29T06:00:00Z",
        "kind: question",
        "status: open",
        "anchors:",
        "  - entity_id: scene:sluice-gate",
        "    field_path: body",
        '    quote: "She kept one hand on the brass release"',
        "replies: []",
        "---",
      ].join("\r\n") +
      "\r\n" +
      exactBody;

    const parsed = parseNoteFile({ path: ".notes/20261229-mira-motive.md", content: initialRaw });
    expect(parsed.parseError).toBeUndefined();
    expect(parsed.issues).toEqual([]);
    expect(parsed.note).not.toBeNull();
    expect(parsed.note!.body).toBe(exactBody);

    const replied = replyToNote(parsed.note!, {
      author: "eric",
      body: "She remembers the harbor flood.",
      createdAt: "2026-12-29T06:05:00Z",
    });
    const reparsedAfterReply = parseNoteFile(replied.file);
    expect(reparsedAfterReply.issues).toEqual([]);
    expect(reparsedAfterReply.note!.body).toBe(exactBody);
    expect(reparsedAfterReply.note!.replies).toHaveLength(1);

    const resolved = setNoteStatus(replied.note, "resolved", {
      resolvedByChangeSet: "cs:20261229-001",
    });
    const reparsedAfterResolve = parseNoteFile(resolved.file);
    expect(reparsedAfterResolve.issues).toEqual([]);
    expect(reparsedAfterResolve.note!.status).toBe("resolved");
    expect(reparsedAfterResolve.note!.resolved_by_change_set).toBe("cs:20261229-001");
    expect(reparsedAfterResolve.note!.body).toBe(exactBody);

    const wontfix = setNoteStatus(resolved.note, "wontfix");
    expect(validateNoteFrontmatter(wontfix.note.data)).toEqual([]);
    expect(wontfix.note.status).toBe("wontfix");

    const reopened = setNoteStatus(wontfix.note, "open");
    expect(validateNoteFrontmatter(reopened.note.data)).toEqual([]);
    expect(reopened.note.status).toBe("open");
    expect(reopened.note.resolved_by_change_set).toBeUndefined();
    expect(parseNoteFile(reopened.file).note!.body).toBe(exactBody);
  });

  it("re-anchors array-indexed field paths by quote and detects orphaned notes", () => {
    const repoFiles = makeSyntheticRepoFiles();
    const created = createNote(
      {
        title: "Brass release beat",
        author: "eric",
        kind: "review",
        anchors: [
          {
            entity_id: "scene:sluice-gate",
            field_path: "beats.1",
            quote: "brass release",
          },
        ],
        body: "Keep this beat tense.",
        createdAt: "2026-12-29T07:00:00Z",
      },
      [],
    );
    expect(validateNoteFrontmatter(created.note.data)).toEqual([]);

    // Shift beats array so "brass release" moves from index 1 -> index 2
    const shiftedData = {
      id: "scene:sluice-gate",
      title: "Sluice Gate",
      chapter_id: "ch:harbor-watch",
      beats: [
        "New opening beat",
        "Mira checks the pressure gauge",
        "She kept one hand on the brass release",
      ],
      revision: 3,
    };

    const reanchored = reanchorNotesForEntityData("scene:sluice-gate", shiftedData, [created.note]);
    expect(reanchored.updatedNotes).toHaveLength(1);
    expect(reanchored.updatedNotes[0].anchors[0].field_path).toBe("beats.2");
    expect(parseNoteFile(reanchored.updatedFiles[0]).issues).toEqual([]);

    // Orphan detection when quote disappears from prose or entity is missing
    const orphanNote = createNote(
      {
        title: "Missing quote",
        author: "fable",
        kind: "question",
        anchors: [
          {
            entity_id: "scene:sluice-gate",
            field_path: "body",
            quote: "sentence that was deleted",
          },
          {
            entity_id: "scene:does-not-exist",
          },
        ],
        body: "Where did this go?",
        createdAt: "2026-12-29T07:01:00Z",
      },
      [created.note],
    );

    const externalProseNote = createNote(
      {
        title: "External prose quote",
        author: "beatrix",
        kind: "idea",
        anchors: [
          {
            entity_id: "scene:dock-escape",
            field_path: "body",
            quote: "Mira vaulted the bulkhead",
          },
        ],
        body: "Add percussive sting here.",
        createdAt: "2026-12-29T07:02:00Z",
      },
      [created.note, orphanNote.note],
    );

    const index = indexStoryFiles([...repoFiles, orphanNote.file, externalProseNote.file]);
    const orphanRes = resolveNoteAnchors(orphanNote.note, index);
    expect(orphanRes.isOrphaned).toBe(true);
    expect(orphanRes.anchors[0].status).toBe("orphaned");
    expect(orphanRes.anchors[1].status).toBe("orphaned");

    const externalRes = resolveNoteAnchors(externalProseNote.note, index);
    expect(externalRes.isOrphaned).toBe(false);
    expect(externalRes.anchors[0].status).toBe("anchored");
    expect(externalRes.anchors[0].matchedQuoteStart).toBeGreaterThan(0);
    expect(externalRes.anchors[0].matchedQuoteEnd).toBeGreaterThan(
      externalRes.anchors[0].matchedQuoteStart!,
    );
  });
});
