import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  assignReviewKeys,
  buildChangeSetFromDiffs,
  buildWebhookHeaders,
  postChangeSetToParticipant,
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


  it("sends Authorization: Bearer over HTTPS and records diagnostic metadata without leaking the secret", async () => {
    const body = JSON.stringify({ id: "cs:20261229-002", summary_note: "café — soirée" });
    const withBearer = await buildWebhookHeaders(body, "  Authorization: Bearer my-routine-key  ", {
      includeBearer: true,
    });
    expect(withBearer.Authorization).toBe("Bearer my-routine-key");

    const plainBearer = await buildWebhookHeaders(body, "Bearer my-routine-key", {
      includeBearer: true,
    });
    expect(plainBearer.Authorization).toBe("Bearer my-routine-key");

    const emptyBearer = await buildWebhookHeaders(body, "   ", { includeBearer: true });
    expect(emptyBearer.Authorization).toBeUndefined();

    const captured: { url: string; headers: Record<string, string>; body: string }[] = [];
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      captured.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    }) as typeof fetch;

    const payload = {
      id: "cs:20261229-002",
      repo_slug: "epic-mech-adventure",
      created_at: "2026-12-29T05:00:00.000Z",
      author: "eric",
      summary_note: "café — soirée",
      changes: [],
    };

    const httpsRes = await postChangeSetToParticipant(
      payload,
      {
        id: "fable",
        name: "Fable",
        webhookUrl: "https://api2.cursor.sh/automations/webhook/test",
        secret: "secret-routine-key-value",
        enabled: true,
      },
      { fetchImpl: mockFetch },
    );
    expect(captured[0].headers.Authorization).toBe("Bearer secret-routine-key-value");
    expect(httpsRes.sentHeaders).toEqual([
      CHANGE_SET_SIGNATURE_HEADER,
      "X-Hub-Signature-256",
      "Authorization",
    ]);
    expect(httpsRes.bodyBytes).toBe(new TextEncoder().encode(captured[0].body).byteLength);
    expect(httpsRes.bodyBytes).toBeGreaterThan(captured[0].body.length);
    expect(JSON.stringify(httpsRes)).not.toContain("secret-routine-key-value");

    const httpRes = await postChangeSetToParticipant(
      payload,
      {
        id: "local",
        name: "Local",
        webhookUrl: "http://127.0.0.1:9999/webhook",
        secret: "secret-routine-key-value",
        enabled: true,
      },
      { fetchImpl: mockFetch },
    );
    expect(captured[1].headers.Authorization).toBeUndefined();
    expect(httpRes.sentHeaders).toEqual([CHANGE_SET_SIGNATURE_HEADER, "X-Hub-Signature-256"]);
  });

  it("tracks files that share an id (series and art manifest) with separate review cursors", () => {
    const make = (kind: string, path: string, revision: number): ReviewEntitySnapshot => ({
      id: "series:vesper",
      kind,
      title: kind,
      path,
      revision,
      data: {},
      body: "",
    });
    const entities = [
      make("art-manifest", "art/manifest.json", 6),
      make("series", "outline/series-arc.md", 2),
      make("audio-bible", "bible/audio-bible.md", 3),
      { ...make("scene", "scene.md", 1), id: "scene:valve-room" },
    ];
    assignReviewKeys(entities);
    expect(entities.map((entity) => entity.reviewKey)).toEqual([
      "diff:art-manifest-vesper",
      "series:vesper",
      "diff:audio-bible-vesper",
      "scene:valve-room",
    ]);

    // Existing data: fable reviewed the series at rev 2, which must not hide the art manifest.
    let reviews = parseReviewsMap({
      fable: { "series:vesper": { last_reviewed_revision: 2, last_reviewed_at: "2026-12-30T21:09:26.774Z" } },
    });
    expect(findUnreviewedEntities(entities, reviews, "fable").map((item) => item.entity.path)).toEqual([
      "art/manifest.json",
      "bible/audio-bible.md",
      "scene.md",
    ]);

    const artManifest = entities[0];
    reviews = markEntitiesReviewed(reviews, "fable", [artManifest], "2026-12-30T22:00:00.000Z");
    expect(validateReviewsMap(reviews)).toEqual([]);
    expect(reviews.fable["series:vesper"].last_reviewed_revision).toBe(2);
    expect(reviews.fable["diff:art-manifest-vesper"].last_reviewed_revision).toBe(6);
    expect(findUnreviewedEntities(entities, reviews, "fable").map((item) => item.entity.path)).toEqual([
      "bible/audio-bible.md",
      "scene.md",
    ]);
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
