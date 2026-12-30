import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildChangeSetFromDiffs,
  buildWebhookHeaders,
  CHANGE_SET_EVENT_HEADER,
  CHANGE_SET_EVENT_VALUE,
  CHANGE_SET_SIGNATURE_HEADER,
  changeSetLogPath,
  computeEntityDiff,
  computeHmacSha256Hex,
  createEmptyPendingChanges,
  diffTextLines,
  findUnreviewedEntities,
  formatChangeSetId,
  markEntitiesReviewed,
  mergePendingMoves,
  nextChangeSetId,
  parsePendingChanges,
  parseReviewsMap,
  recordMove,
  serializePendingChanges,
  validateChangeSet,
  validateReviewsMap,
  verifyHmacSha256Signature,
  type ReviewEntitySnapshot,
} from "../index.js";

const SAMPLE_ENTITIES: ReviewEntitySnapshot[] = [
  {
    id: "scene:valve-room",
    path: "chapters/sluice-gate/scenes/valve-room.md",
    title: "Valve Room",
    kind: "scene",
    revision: 3,
    data: { id: "scene:valve-room", title: "Valve Room", mood: "tense", revision: 3 },
    body: "Line one.\nLine two revised.\nLine three.",
  },
  {
    id: "scene:overflow-grate",
    path: "chapters/sluice-gate/scenes/overflow-grate.md",
    title: "Overflow Grate",
    kind: "scene",
    revision: 2,
    data: { id: "scene:overflow-grate", title: "Overflow Grate", revision: 2 },
    body: "Water rushes past the grate.",
    legacyLastReviewedRevision: 2,
  },
  {
    id: "char:mira-vance",
    path: "bible/characters/mira-vance.md",
    title: "Mira Vance",
    kind: "character",
    revision: 2,
    data: { id: "char:mira-vance", name: "Mira Vance", revision: 2 },
    body: "Engineer from the upper tiers.",
    legacyLastReviewedRevision: 1,
  },
];

describe("Phase 3: reviews, diffs, change-sets, HMAC, and pending ops", () => {
  it("detects unreviewed entities from reviews.json with deprecated last_reviewed_revision fallback", () => {
    const reviews = parseReviewsMap({
      fable: {
        "scene:valve-room": {
          last_reviewed_revision: 1,
          last_reviewed_at: "2026-12-28T20:00:00.000Z",
        },
      },
    });

    const unreviewed = findUnreviewedEntities(SAMPLE_ENTITIES, reviews, "fable");
    // valve-room: rev 3 > cursor 1 (reviews.json)
    // overflow-grate: rev 2 == legacy 2 (reviewed via fallback)
    // mira-vance: rev 2 > legacy 1 (unreviewed via fallback)
    expect(unreviewed.map((u) => ({ id: u.entity.id, cursor: u.cursorRevision, src: u.cursorSource }))).toEqual([
      { id: "scene:valve-room", cursor: 1, src: "reviews.json" },
      { id: "char:mira-vance", cursor: 1, src: "legacy" },
    ]);
  });

  it("computes frontmatter field diffs and readable line-by-line prose diffs", () => {
    const entity = SAMPLE_ENTITIES[0];
    const diff = computeEntityDiff(entity, 1, {
      revision: 1,
      source: "git",
      data: { id: "scene:valve-room", title: "Valve Room", mood: "calm", revision: 1 },
      body: "Line one.\nLine two original.\nLine three.",
    });

    expect(diff.baselineSource).toBe("git");
    expect(diff.fieldDeltas).toEqual([{ fieldPath: "mood", before: "calm", after: "tense" }]);
    expect(diff.bodyChanged).toBe(true);
    expect(diff.bodyDiffLines).toEqual([
      { kind: "context", text: "Line one." },
      { kind: "remove", text: "Line two original." },
      { kind: "add", text: "Line two revised." },
      { kind: "context", text: "Line three." },
    ]);

    expect(diffTextLines("same", "same")).toEqual([]);
  });

  it("builds a schema-valid cs:YYYYMMDD-NNN change-set with edits, moves, review_flags, and notify", () => {
    const diff = computeEntityDiff(SAMPLE_ENTITIES[0], 1, {
      revision: 1,
      source: "snapshot",
      data: { id: "scene:valve-room", title: "Valve Room", mood: "calm", revision: 1 },
      body: "Line one.\nLine two original.\nLine three.",
    });

    let pending = createEmptyPendingChanges();
    pending = recordMove(pending, {
      entityId: "scene:valve-room",
      filePath: "chapters/sluice-gate/scenes/valve-room.md",
      fromParent: "ch:sluice-gate",
      toParent: "ch:drowned-aqueduct",
      fromIndex: 0,
      toIndex: 1,
      author: "eric",
      timestamp: "2026-12-29T05:10:00.000Z",
    });

    const date = new Date("2026-12-29T05:15:00.000Z");
    const id = nextChangeSetId(["cs:20261229-001", "cs:20261229-002"], date);
    expect(id).toBe("cs:20261229-003");
    expect(formatChangeSetId(date, 1)).toBe("cs:20261229-001");
    expect(changeSetLogPath(id)).toBe(".story-editor/changesets/cs-20261229-003.json");

    const payload = buildChangeSetFromDiffs([diff], pending, {
      id,
      repoSlug: "sample-story",
      author: "eric",
      notify: ["fable", "beatrix"],
      summaryNote: "Raised tension in valve room and moved scene to chapter 2.",
      createdAt: "2026-12-29T05:15:00.000Z",
    });

    expect(validateChangeSet(payload)).toEqual([]);
    expect(payload.notify).toEqual(["fable", "beatrix"]);
    expect(payload.review_flags).toEqual([
      "state-diff-review:ch:sluice-gate",
      "state-diff-review:ch:drowned-aqueduct",
    ]);
    expect(payload.changes.map((c) => (c.op === "move" ? "move" : c.field_path))).toEqual([
      "mood",
      "body",
      "move",
    ]);
  });

  it("signs webhook payloads with HMAC-SHA256 matching standard test vectors", async () => {
    // RFC 4231 Test Case 2: Key = "Jefe", Data = "what do ya want for nothing?"
    const rfcHex = await computeHmacSha256Hex("Jefe", "what do ya want for nothing?");
    expect(rfcHex).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");

    // Empty secret matches Node crypto.createHmac("sha256", "")
    const body = JSON.stringify({ id: "cs:20261229-001" });
    const emptyExpected = createHmac("sha256", "").update(body).digest("hex");
    expect(await computeHmacSha256Hex("", body)).toBe(emptyExpected);

    const headers = await buildWebhookHeaders(body, "top-secret-key");
    expect(headers[CHANGE_SET_EVENT_HEADER]).toBe(CHANGE_SET_EVENT_VALUE);
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["X-Hub-Signature-256"]).toBe(headers[CHANGE_SET_SIGNATURE_HEADER]);
    expect(
      await verifyHmacSha256Signature("top-secret-key", body, headers[CHANGE_SET_SIGNATURE_HEADER]),
    ).toBe(true);
    expect(
      await verifyHmacSha256Signature("wrong-secret", body, headers[CHANGE_SET_SIGNATURE_HEADER]),
    ).toBe(false);
  });

  it("advances per-participant cursors in reviews.json and validates against reviews.schema.json", () => {
    const initial = parseReviewsMap({});
    const updated = markEntitiesReviewed(
      initial,
      "fable",
      [
        { id: "scene:valve-room", revision: 3 },
        { id: "char:mira-vance", revision: 2 },
      ],
      "2026-12-29T05:20:00.000Z",
    );

    expect(validateReviewsMap(updated)).toEqual([]);
    expect(updated.fable["scene:valve-room"]).toEqual({
      last_reviewed_revision: 3,
      last_reviewed_at: "2026-12-29T05:20:00.000Z",
    });

    // After marking reviewed, those entities are no longer unreviewed for fable
    const remaining = findUnreviewedEntities(SAMPLE_ENTITIES, updated, "fable");
    expect(remaining).toEqual([]);
  });

  it("persists, parses, and merges pending move ops across restarts", () => {
    let unsaved = createEmptyPendingChanges();
    unsaved = recordMove(unsaved, {
      entityId: "scene:unplaced-ambush",
      filePath: "brainstorm/drafts/passages/unplaced-ambush.md",
      fromParent: "unplaced",
      toParent: "ch:sluice-gate",
      fromIndex: 0,
      toIndex: 2,
      author: "eric",
      timestamp: "2026-12-29T05:05:00.000Z",
    });

    const serialized = serializePendingChanges(unsaved, "2026-12-29T05:05:01.000Z");
    const restored = parsePendingChanges(serialized);
    expect(restored.items).toHaveLength(1);
    expect(restored.reviewFlags).toEqual(["state-diff-review:ch:sluice-gate"]);

    // Merging the same move again deduplicates it
    const mergedSame = mergePendingMoves(restored, unsaved);
    expect(mergedSame.items).toHaveLength(1);

    // Merging a second move appends it
    const second = recordMove(createEmptyPendingChanges(), {
      entityId: "scene:valve-room",
      fromParent: "ch:sluice-gate",
      toParent: "ch:drowned-aqueduct",
      fromIndex: 0,
      toIndex: 0,
      author: "eric",
      timestamp: "2026-12-29T05:06:00.000Z",
    });
    const mergedBoth = mergePendingMoves(restored, second);
    expect(mergedBoth.items).toHaveLength(2);
    expect(mergedBoth.reviewFlags).toEqual([
      "state-diff-review:ch:sluice-gate",
      "state-diff-review:ch:drowned-aqueduct",
    ]);
  });
});
