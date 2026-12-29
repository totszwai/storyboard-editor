import { describe, expect, it } from "vitest";
import { createSchemaValidator } from "@storyboard-editor/schema";
import {
  buildChangeSet,
  createEmptyPendingChanges,
  recordEntityEdit,
  recordMove,
} from "../index.js";

describe("packages/changes", () => {
  it("records coalesced edits and moves with review flags that validate against change-set.schema.json", () => {
    let state = createEmptyPendingChanges();

    state = recordEntityEdit(state, {
      entityId: "scene:valve-room",
      filePath: "chapters/sluice-gate/scenes/valve-room.md",
      beforeData: { id: "scene:valve-room", title: "Old Title", revision: 1 },
      afterData: { id: "scene:valve-room", title: "Mid Title", revision: 2 },
      baseRevision: 1,
      newRevision: 2,
      author: "eric",
      timestamp: "2026-12-29T05:00:00.000Z",
    });

    // Second edit to same field coalesces, keeping original before + base_revision
    state = recordEntityEdit(state, {
      entityId: "scene:valve-room",
      filePath: "chapters/sluice-gate/scenes/valve-room.md",
      beforeData: { id: "scene:valve-room", title: "Mid Title", revision: 2 },
      afterData: { id: "scene:valve-room", title: "Final Title", revision: 3 },
      baseRevision: 2,
      newRevision: 3,
      author: "eric",
      timestamp: "2026-12-29T05:01:00.000Z",
    });

    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      op: "edit",
      entity_id: "scene:valve-room",
      field_path: "title",
      before: "Old Title",
      after: "Final Title",
      base_revision: 1,
      new_revision: 3,
    });

    // Cross-chapter move adds review flags for both chapters
    state = recordMove(state, {
      entityId: "scene:valve-room",
      filePath: "chapters/sluice-gate/scenes/valve-room.md",
      fromParent: "ch:sluice-gate",
      toParent: "ch:drowned-aqueduct",
      fromIndex: 0,
      toIndex: 0,
      author: "eric",
      timestamp: "2026-12-29T05:02:00.000Z",
    });

    expect(state.reviewFlags).toEqual([
      "state-diff-review:ch:sluice-gate",
      "state-diff-review:ch:drowned-aqueduct",
    ]);

    // Move from unplaced
    state = recordMove(state, {
      entityId: "scene:unplaced-ambush",
      filePath: "brainstorm/drafts/passages/unplaced-ambush.md",
      fromParent: "unplaced",
      toParent: "ch:sluice-gate",
      fromIndex: 0,
      toIndex: 1,
      author: "eric",
      timestamp: "2026-12-29T05:03:00.000Z",
    });

    const payload = buildChangeSet(state, {
      id: "cs:phase2-test",
      repoSlug: "sample-story",
      author: "eric",
      createdAt: "2026-12-29T05:04:00.000Z",
    });

    const validator = createSchemaValidator();
    const errors = validator.validate("change-set", payload);
    expect(errors).toEqual([]);
    expect(payload.notify).toEqual(["fable"]);
  });

  it("drops an edit entry if a subsequent edit reverts the field to its original value", () => {
    let state = createEmptyPendingChanges();
    state = recordEntityEdit(state, {
      entityId: "char:mira-vance",
      filePath: "bible/characters/mira-vance.md",
      beforeData: { id: "char:mira-vance", name: "Mira" },
      afterData: { id: "char:mira-vance", name: "Mira V." },
      baseRevision: 1,
      newRevision: 2,
      author: "eric",
    });
    expect(state.items).toHaveLength(1);

    state = recordEntityEdit(state, {
      entityId: "char:mira-vance",
      filePath: "bible/characters/mira-vance.md",
      beforeData: { id: "char:mira-vance", name: "Mira V." },
      afterData: { id: "char:mira-vance", name: "Mira" },
      baseRevision: 2,
      newRevision: 3,
      author: "eric",
    });
    expect(state.items).toHaveLength(0);
  });
});
