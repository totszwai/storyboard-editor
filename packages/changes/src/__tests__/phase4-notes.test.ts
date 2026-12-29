import { describe, expect, it } from "vitest";
import {
  applyNoteItemsToChangeSet,
  buildChangeSetFromDiffs,
  createEmptyPendingChanges,
  mergePendingMoves,
  recordNoteActivity,
  validateChangeSet,
  type EditChangeItem,
} from "../index.js";

describe("Phase 4 note integration in @storyboard-editor/changes", () => {
  it("records note activity in pending changes without bumping story revisions and includes in change-set when valid", () => {
    let pending = createEmptyPendingChanges();
    pending = recordNoteActivity(pending, {
      noteId: "note:20261229-mira-motive",
      filePath: ".notes/20261229-mira-motive.md",
      action: "create",
      before: null,
      after: { status: "open", kind: "question" },
      author: "eric",
      timestamp: "2026-12-29T08:00:00Z",
      summary: "created question note",
    });

    expect(pending.items).toHaveLength(1);
    const noteItem = pending.items[0] as EditChangeItem;
    expect(noteItem.op).toBe("edit");
    expect(noteItem.entity_id).toBe("note:20261229-mira-motive");
    expect(noteItem.field_path).toBe("notes/note:20261229-mira-motive");
    expect(noteItem.base_revision).toBeUndefined();
    expect(noteItem.new_revision).toBeUndefined();

    // mergePendingMoves preserves note items across saves
    const merged = mergePendingMoves(createEmptyPendingChanges(), pending);
    expect(merged.items).toHaveLength(1);

    // Valid path: note item validates against change-set.schema.json and is included in changes[]
    const payload = buildChangeSetFromDiffs([], merged, {
      id: "cs:20261229-001",
      repoSlug: "test-repo",
      author: "eric",
      notify: ["fable"],
      createdAt: "2026-12-29T08:05:00Z",
    });
    expect(validateChangeSet(payload)).toEqual([]);
    expect(payload.changes).toHaveLength(1);
    expect(payload.changes[0].entity_id).toBe("note:20261229-mira-motive");

    // Fallback path: if schema validation rejects note items, omit them and add summary_note line
    const fallback = applyNoteItemsToChangeSet(
      { ...payload, changes: [], summary_note: "Edited chapter 1" },
      [noteItem],
      () => [{ path: "/changes/0/entity_id", message: "simulated schema rejection" }],
    );
    expect(fallback.notesIncludedInChanges).toBe(false);
    expect(fallback.payload.changes).toHaveLength(0);
    expect(fallback.payload.summary_note).toContain("Edited chapter 1");
    expect(fallback.payload.summary_note).toContain("note:20261229-mira-motive");
  });
});
