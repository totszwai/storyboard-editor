import { describe, expect, it } from "vitest";
import {
  buildChangeSetFromPending,
  createEmptyPendingChanges,
  getUndeliveredParticipantIds,
  mergePendingChanges,
  parseChangeSetDeliveries,
  parsePendingChanges,
  postChangeSetToParticipants,
  recordChangeSetDeliveries,
  recordEntityEdit,
  serializeChangeSetDeliveries,
  serializePendingChanges,
  validateChangeSet,
  type ChangeSetLogEntry,
  type ParticipantConfig,
} from "../index.js";

describe("Bug 1: per-participant delivery tracking and Resend clearing", () => {
  const participants: ParticipantConfig[] = [
    {
      id: "fable",
      name: "Fable",
      webhookUrl: "https://example.test/webhooks/fable",
      secret: "secret-fable",
      enabled: true,
    },
    {
      id: "beatrix",
      name: "Beatrix",
      webhookUrl: "https://example.test/webhooks/beatrix",
      secret: "secret-beatrix",
      enabled: true,
    },
  ];

  it("persists 2xx delivery results on Notify and clears undelivered status after Resend succeeds", async () => {
    let pending = createEmptyPendingChanges();
    pending = recordEntityEdit(pending, {
      entityId: "scene:valve-room",
      filePath: "chapters/sluice-gate/scenes/valve-room.md",
      beforeData: { id: "scene:valve-room", title: "Valve Room", mood: "calm", revision: 2 },
      afterData: { id: "scene:valve-room", title: "Valve Room", mood: "tense", revision: 3 },
      baseRevision: 2,
      newRevision: 3,
      author: "eric",
      timestamp: "2026-12-30T05:18:00.000Z",
    });

    const payload = buildChangeSetFromPending(pending, {
      id: "cs:20261230-001",
      repoSlug: "sample-story",
      author: "eric",
      notify: ["fable", "beatrix"],
      createdAt: "2026-12-30T05:18:00.000Z",
    });

    // Initial Notify: fable fails (401), beatrix succeeds (200)
    const initialFetch = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/fable")) {
        return new Response('{"code":"error"}', { status: 401 });
      }
      return new Response('{"ok":true}', { status: 200 });
    }) as typeof fetch;

    const initialResults = await postChangeSetToParticipants(payload, participants, {
      fetchImpl: initialFetch,
    });

    let deliveriesMap = recordChangeSetDeliveries({}, payload.id, initialResults);
    deliveriesMap = parseChangeSetDeliveries(serializeChangeSetDeliveries(deliveriesMap));

    const entryAfterInitial: ChangeSetLogEntry = {
      filePath: ".story-editor/changesets/cs-20261230-001.json",
      payload,
      deliveries: deliveriesMap[payload.id],
    };
    expect(getUndeliveredParticipantIds(entryAfterInitial)).toEqual(["fable"]);

    // Resend to fable succeeds with HTTP 200
    const resendFetch = (async () => new Response('{"ok":true}', { status: 200 })) as typeof fetch;
    const resendResults = await postChangeSetToParticipants(payload, [participants[0]], {
      fetchImpl: resendFetch,
    });

    deliveriesMap = recordChangeSetDeliveries(deliveriesMap, payload.id, resendResults);
    deliveriesMap = parseChangeSetDeliveries(serializeChangeSetDeliveries(deliveriesMap));

    const entryAfterResend: ChangeSetLogEntry = {
      filePath: ".story-editor/changesets/cs-20261230-001.json",
      payload,
      deliveries: deliveriesMap[payload.id],
    };
    expect(getUndeliveredParticipantIds(entryAfterResend)).toEqual([]);
    expect(entryAfterResend.deliveries?.find((d) => d.participantId === "fable")).toMatchObject({
      status: "sent",
      httpStatus: 200,
    });
    expect(entryAfterResend.deliveries?.find((d) => d.participantId === "beatrix")).toMatchObject({
      status: "sent",
      httpStatus: 200,
    });
  });
});

describe("Bug 2: change-set includes only pending edits since last Notify with baseline before values", () => {
  it("sends exactly the one edited field with correct before/base_revision and omits unchanged entities", () => {
    // Synthetic repo with 3 loaded entities and no reviews.json cursors
    const repoEntities = [
      {
        id: "scene:valve-room",
        path: "chapters/sluice-gate/scenes/valve-room.md",
        revision: 2,
        data: { id: "scene:valve-room", title: "Valve Room", mood: "calm", pov: "char:mira-vance", revision: 2 },
        body: "Water hissed through the brass valve.",
      },
      {
        id: "scene:overflow-grate",
        path: "chapters/sluice-gate/scenes/overflow-grate.md",
        revision: 4,
        data: { id: "scene:overflow-grate", title: "Overflow Grate", mood: "quiet", revision: 4 },
        body: "Unchanged prose.",
      },
      {
        id: "char:mira-vance",
        path: "bible/characters/mira-vance.md",
        revision: 3,
        data: { id: "char:mira-vance", name: "Mira Vance", role: "protagonist", revision: 3 },
        body: "Unchanged character sheet.",
      },
    ];

    // Edit one field on one entity
    const target = repoEntities[0];
    let unsaved = createEmptyPendingChanges();
    unsaved = recordEntityEdit(unsaved, {
      entityId: target.id,
      filePath: target.path,
      beforeData: target.data,
      afterData: { ...target.data, mood: "tense", revision: 3 },
      baseRevision: 2,
      newRevision: 3,
      author: "eric",
      timestamp: "2026-12-30T05:10:00.000Z",
    });

    // Simulate Save: persist to pending.json and reload from disk
    const persistedOnDisk = serializePendingChanges(
      mergePendingChanges(createEmptyPendingChanges(), unsaved),
      "2026-12-30T05:10:01.000Z",
    );
    const reloadedPending = parsePendingChanges(persistedOnDisk);

    // Simulate Notify
    const payload = buildChangeSetFromPending(reloadedPending, {
      id: "cs:20261230-002",
      repoSlug: "synthetic-story",
      author: "eric",
      notify: ["fable"],
      createdAt: "2026-12-30T05:11:00.000Z",
    });

    expect(validateChangeSet(payload)).toEqual([]);
    expect(payload.changes).toHaveLength(1);
    expect(payload.changes[0]).toMatchObject({
      op: "edit",
      entity_id: "scene:valve-room",
      file_path: "chapters/sluice-gate/scenes/valve-room.md",
      field_path: "mood",
      before: "calm",
      after: "tense",
      base_revision: 2,
      new_revision: 3,
    });
  });

  it("coalesces repeated edits across saves and preserves MCP-appended edits in pending.json", () => {
    // MCP server wrote an edit to pending.json
    let diskPending = createEmptyPendingChanges();
    diskPending = recordEntityEdit(diskPending, {
      entityId: "char:mira-vance",
      filePath: "bible/characters/mira-vance.md",
      beforeData: { id: "char:mira-vance", role: "engineer" },
      afterData: { id: "char:mira-vance", role: "chief engineer" },
      baseRevision: 1,
      newRevision: 2,
      author: "fable",
      timestamp: "2026-12-30T05:00:00.000Z",
    });

    // Editor edits the same field again, and edits a second field then reverts it
    let editorUnsaved = createEmptyPendingChanges();
    editorUnsaved = recordEntityEdit(editorUnsaved, {
      entityId: "char:mira-vance",
      filePath: "bible/characters/mira-vance.md",
      beforeData: { id: "char:mira-vance", role: "chief engineer" },
      afterData: { id: "char:mira-vance", role: "lead engineer" },
      baseRevision: 2,
      newRevision: 3,
      author: "eric",
      timestamp: "2026-12-30T05:05:00.000Z",
    });

    const merged = mergePendingChanges(diskPending, editorUnsaved);
    expect(merged.items).toHaveLength(1);
    expect(merged.items[0]).toMatchObject({
      entity_id: "char:mira-vance",
      field_path: "role",
      before: "engineer",
      after: "lead engineer",
      base_revision: 1,
      new_revision: 3,
      author: "eric",
    });

    // Reverting back to "engineer" removes the pending edit
    const reverted = recordEntityEdit(createEmptyPendingChanges(), {
      entityId: "char:mira-vance",
      filePath: "bible/characters/mira-vance.md",
      beforeData: { id: "char:mira-vance", role: "lead engineer" },
      afterData: { id: "char:mira-vance", role: "engineer" },
      baseRevision: 3,
      newRevision: 4,
      author: "eric",
      timestamp: "2026-12-30T05:06:00.000Z",
    });
    expect(mergePendingChanges(merged, reverted).items).toHaveLength(0);
  });
});
