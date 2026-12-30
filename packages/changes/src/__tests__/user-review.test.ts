import { describe, expect, it } from "vitest";
import {
  excludeAuthorItems,
  findUnreviewedByOthers,
  findUnreviewedEntities,
  forgetChangeSetDeliveries,
  getUndeliveredParticipantIds,
  nextUnusedChangeSetId,
  parseDeletedChangeSetIds,
  serializeChangeSetDeliveries,
  withSeededReviewer,
  NOTHING_TO_SEND,
  type ChangeSetLogEntry,
  type ReviewEntitySnapshot,
} from "../index.js";

const cursor = (revision: number) => ({
  last_reviewed_revision: revision,
  last_reviewed_at: "2026-12-30T10:00:00.000Z",
});

function entity(id: string, revision: number, updatedBy: string): ReviewEntitySnapshot {
  return { id, path: `bible/${id}.md`, title: id, kind: "character", revision, data: { updated_by: updatedBy }, body: "" };
}

describe("review as the current user", () => {
  it("seeds the user's cursors from fable until the user has review state", () => {
    const reviews = { fable: { "char:a": cursor(3) } };
    expect(withSeededReviewer(reviews, "eric").eric).toEqual({ "char:a": cursor(3) });
    const own = { ...reviews, eric: { "char:a": cursor(1) } };
    expect(withSeededReviewer(own, "eric")).toBe(own);
  });

  it("hides the user's own changes but keeps files others changed before the user", () => {
    const entities = [entity("char:mine", 4, "eric"), entity("char:mixed", 5, "eric"), entity("char:fable", 2, "fable")];
    const reviews = { eric: { "char:mine": cursor(3), "char:mixed": cursor(3), "char:fable": cursor(1) } };
    const pending = [
      {
        entity_id: "char:mixed",
        file_path: "bible/char:mixed.md",
        field_path: "name",
        before: "a",
        after: "b",
        author: "fable",
        timestamp: "2026-12-30T11:00:00.000Z",
        base_revision: 3,
        new_revision: 4,
      },
    ];
    const unreviewed = findUnreviewedEntities(entities, reviews, "eric");
    const result = findUnreviewedByOthers(unreviewed, reviews, "eric", pending, []);
    expect(result.map((item) => item.entity.id)).toEqual(["char:mixed", "char:fable"]);
  });
});

describe("notify and change-set log", () => {
  it("drops the recipient's own pending items", () => {
    const state = {
      items: [
        { entity_id: "char:a", field_path: "name", before: 1, after: 2, author: "Fable", timestamp: "t" },
        { entity_id: "char:b", field_path: "name", before: 1, after: 2, author: "eric", timestamp: "t" },
      ],
      reviewFlags: [],
    };
    expect(excludeAuthorItems(state, "fable").items.map((item) => item.entity_id)).toEqual(["char:b"]);
  });

  it("never reuses a deleted change-set id and treats nothing-to-send as delivered", () => {
    const forgotten = forgetChangeSetDeliveries({ "cs:20261230-002": [] }, [], "cs:20261230-002");
    const raw = serializeChangeSetDeliveries(forgotten.deliveries, undefined, forgotten.deletedIds);
    expect(parseDeletedChangeSetIds(raw)).toEqual(["cs:20261230-002"]);
    const date = new Date("2026-12-30T12:00:00.000Z");
    expect(nextUnusedChangeSetId(["cs:20261230-001"], parseDeletedChangeSetIds(raw), date)).toBe("cs:20261230-003");

    const entry: ChangeSetLogEntry = {
      filePath: "x",
      payload: {
        id: "cs:20261230-003",
        repo_slug: "r",
        created_at: "t",
        author: "eric",
        notify: ["fable"],
        changes: [],
      },
      deliveries: [
        {
          participantId: "fable",
          participantName: "Fable",
          webhookUrl: "",
          status: "skipped",
          error: NOTHING_TO_SEND,
          sentAt: "t",
        },
      ],
    };
    expect(getUndeliveredParticipantIds(entry)).toEqual([]);
  });
});
