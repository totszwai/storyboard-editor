import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parseMarkdownFrontmatter } from "@storyboard-editor/repo";
import {
  parsePendingChanges,
  PENDING_FILE_PATH,
  REVIEWS_FILE_PATH,
  validateReviewsMap,
} from "@storyboard-editor/changes";
import { StoryRepoContext, createStoryMcpServer, startHttpServer } from "../index.js";
import { isNoteTooBroad } from "../tools/addNote.js";

const FIXTURE_DIR = resolve(process.cwd(), "fixtures/sample-story");
const tempDirs: string[] = [];

function createTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "storyboard-mcp-test-"));
  cpSync(FIXTURE_DIR, dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

async function connectInMemory(repoRoot: string, readonly = false): Promise<{
  client: Client;
  close: () => Promise<void>;
}> {
  const ctx = new StoryRepoContext({ repoRoot, readonly });
  const server = createStoryMcpServer(ctx);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.1.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

function parseToolJson(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content.find((c) => c.type === "text")?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

function snapshotRepo(dir: string, prefix = ""): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + entry.name;
    if (entry.isDirectory()) Object.assign(snapshot, snapshotRepo(join(dir, entry.name), `${rel}/`));
    else snapshot[rel] = readFileSync(join(dir, entry.name), "utf8");
  }
  return snapshot;
}

async function connectHttp(url: string, token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "http-test-client", version: "0.1.0" });
  await client.connect(transport);
  return client;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("@storyboard-editor/mcp", () => {
  it("reads entities with field filtering, searches fuzzily, lists outline, and groups validation issues", async () => {
    const repo = createTempRepo();
    const { client, close } = await connectInMemory(repo);
    try {
      const entityRes = await client.callTool({
        name: "get_entity",
        arguments: { id: "scene:overflow-grate", fields: ["title", "pov"] },
      });
      expect(entityRes.isError).toBeFalsy();
      const entityData = parseToolJson(entityRes);
      expect(entityData.revision).toBe(1);
      expect(entityData.data).toEqual({ title: "The Overflow Grate", pov: "char:mira-vance" });
      expect(entityData.body).toBeUndefined();

      const searchRes = await client.callTool({
        name: "search",
        arguments: { query: "mira", type: "char" },
      });
      const searchData = parseToolJson(searchRes);
      expect(searchData.count).toBe(1);
      expect((searchData.results as Array<{ id: string }>)[0].id).toBe("char:mira-vance");

      const outlineRes = await client.callTool({ name: "list_outline", arguments: {} });
      const outlineData = parseToolJson(outlineRes);
      expect((outlineData.series as unknown[]).length).toBe(1);
      expect((outlineData.unplaced_scenes as unknown[]).length).toBeGreaterThanOrEqual(1);

      const valRes = await client.callTool({ name: "validate", arguments: {} });
      const valData = parseToolJson(valRes);
      expect(valData.valid).toBe(true);
    } finally {
      await close();
    }
  });

  it("edit_field preserves body byte-for-byte, bumps revision, rejects invalid schema and revision conflicts", async () => {
    const repo = createTempRepo();
    const scenePath = join(repo, "chapters", "sluice-gate", "scenes", "overflow-grate.md");
    // Inject a YAML comment to verify comment & key-order preservation
    const rawWithComment = readFileSync(scenePath, "utf8").replace("---\n", "---\n# Keep this YAML comment\n");
    writeFileSync(scenePath, rawWithComment, "utf8");
    const originalBody = parseMarkdownFrontmatter(rawWithComment).body;
    const { client, close } = await connectInMemory(repo);

    try {
      const conflictRes = await client.callTool({
        name: "edit_field",
        arguments: {
          id: "scene:overflow-grate",
          field_path: "title",
          value: "Should Fail",
          author: "fable",
          expected_revision: 99,
        },
      });
      expect(conflictRes.isError).toBe(true);
      expect(parseToolJson(conflictRes).code).toBe("REVISION_CONFLICT");

      const invalidRes = await client.callTool({
        name: "edit_field",
        arguments: {
          id: "scene:overflow-grate",
          field_path: "canon_status",
          value: "not-a-valid-status",
          author: "fable",
          expected_revision: 1,
        },
      });
      expect(invalidRes.isError).toBe(true);
      expect(parseToolJson(invalidRes).code).toBe("SCHEMA_INVALID");
      expect(readFileSync(scenePath, "utf8")).toBe(rawWithComment);

      const okRes = await client.callTool({
        name: "edit_field",
        arguments: {
          id: "scene:overflow-grate",
          field_path: "title",
          value: "Overflow Grate Surge",
          author: "beatrix",
          expected_revision: 1,
        },
      });
      expect(okRes.isError).toBeFalsy();
      const okData = parseToolJson(okRes);
      expect(okData.base_revision).toBe(1);
      expect(okData.new_revision).toBe(2);

      const updatedRaw = readFileSync(scenePath, "utf8");
      expect(updatedRaw).toContain("# Keep this YAML comment");
      const updatedParsed = parseMarkdownFrontmatter(updatedRaw);
      expect(updatedParsed.body).toBe(originalBody);
      expect(updatedParsed.data?.revision).toBe(2);
      expect(updatedParsed.data?.updated_by).toBe("beatrix");

      const pending = parsePendingChanges(readFileSync(join(repo, PENDING_FILE_PATH), "utf8"));
      expect(pending.items.some((i) => i.entity_id === "scene:overflow-grate")).toBe(true);
    } finally {
      await close();
    }
  });

  it("edit_body updates prose with optimistic concurrency", async () => {
    const repo = createTempRepo();
    const { client, close } = await connectInMemory(repo);
    try {
      const badRes = await client.callTool({
        name: "edit_body",
        arguments: {
          id: "scene:overflow-grate",
          new_body: "Updated prose.",
          expected_revision: 99,
          author: "fable",
        },
      });
      expect(badRes.isError).toBe(true);

      const okRes = await client.callTool({
        name: "edit_body",
        arguments: {
          id: "scene:overflow-grate",
          new_body: "The brass wheel shrieked and gave way.",
          expected_revision: 1,
          author: "fable",
        },
      });
      expect(okRes.isError).toBeFalsy();
      expect(parseToolJson(okRes).new_revision).toBe(2);

      const fetched = parseToolJson(
        await client.callTool({
          name: "get_entity",
          arguments: { id: "scene:overflow-grate", include_body: true },
        }),
      );
      expect(String(fetched.body)).toContain("The brass wheel shrieked and gave way.");
    } finally {
      await close();
    }
  });

  it("edit_body persists prose for single-file scenes and two-file scenes", async () => {
    const repo = createTempRepo();
    const singleFilePath = join(repo, "drafts/passages/01-tavern.md");
    const card = readFileSync(join(repo, "chapters/sluice-gate/scenes/valve-room.md"), "utf8");
    writeFileSync(
      singleFilePath,
      card
        .replace("id: scene:valve-room", "id: scene:tavern-noon-shift")
        .replace("prose_file: drafts/passages/valve-room.md", "prose_file: ./01-tavern.md") +
        "\nOriginal tavern prose.\n",
    );
    const { client, close } = await connectInMemory(repo);
    const readBody = async (id: string) =>
      parseToolJson(
        await client.callTool({ name: "get_entity", arguments: { id, include_body: true } }),
      );
    try {
      const singleRes = await client.callTool({
        name: "edit_body",
        arguments: {
          id: "scene:tavern-noon-shift",
          new_body: "Rewritten tavern prose.",
          expected_revision: 1,
          author: "fable",
        },
      });
      expect(singleRes.isError).toBeFalsy();
      const single = await readBody("scene:tavern-noon-shift");
      expect(single.revision).toBe(2);
      expect(String(single.body)).toContain("Rewritten tavern prose.");
      expect(String(single.body)).not.toContain("Original tavern prose.");
      const savedSingle = readFileSync(singleFilePath, "utf8");
      expect(savedSingle.startsWith("---\n")).toBe(true);
      expect(savedSingle).toContain("revision: 2");

      const twoFileRes = await client.callTool({
        name: "edit_body",
        arguments: {
          id: "scene:valve-room",
          new_body: "Rewritten valve room prose.",
          expected_revision: 1,
          author: "fable",
        },
      });
      expect(twoFileRes.isError).toBeFalsy();
      const twoFile = await readBody("scene:valve-room");
      expect(twoFile.revision).toBe(2);
      expect(String(twoFile.body)).toContain("Rewritten valve room prose.");
      expect(readFileSync(join(repo, "drafts/passages/valve-room.md"), "utf8")).toContain(
        "Rewritten valve room prose.",
      );
    } finally {
      await close();
    }
  });

  it("move_scene rewrites orders, regenerates draft.md, and records cross-chapter review_flags", async () => {
    const repo = createTempRepo();
    const { client, close } = await connectInMemory(repo);
    try {
      const moveRes = await client.callTool({
        name: "move_scene",
        arguments: {
          scene_id: "scene:overflow-grate",
          to_parent: "ch:drowned-aqueduct",
          to_index: 0,
          author: "fable",
          expected_revision: 1,
        },
      });
      expect(moveRes.isError).toBeFalsy();
      const moveData = parseToolJson(moveRes);
      const flags = moveData.review_flags as string[];
      expect(flags).toContain("state-diff-review:ch:sluice-gate");
      expect(flags).toContain("state-diff-review:ch:drowned-aqueduct");

      const draftPath = join(repo, "chapters", "drowned-aqueduct", "draft.md");
      const draftRaw = readFileSync(draftPath, "utf8");
      expect(draftRaw).toContain("GENERATED — do not edit");
      expect(draftRaw).toContain("The iron grate groaned against the tide.");

      const chapterCard = parseMarkdownFrontmatter(
        readFileSync(join(repo, "chapters", "drowned-aqueduct", "card.md"), "utf8"),
      );
      expect(chapterCard.data?.draft_generated).toBe(true);

      const pending = parsePendingChanges(readFileSync(join(repo, PENDING_FILE_PATH), "utf8"));
      expect(pending.items.some((i) => i.op === "move" && i.entity_id === "scene:overflow-grate")).toBe(true);
      expect(pending.reviewFlags).toContain("state-diff-review:ch:drowned-aqueduct");
    } finally {
      await close();
    }
  });

  it("create_entity creates a schema-valid stub sheet and clears dangling refs", async () => {
    const repo = createTempRepo();
    const { client, close } = await connectInMemory(repo);
    try {
      // Point scene:overflow-grate staging.location to a missing location first
      const editRes = await client.callTool({
        name: "edit_field",
        arguments: {
          id: "scene:overflow-grate",
          field_path: "staging.location",
          value: "loc:harbor-pier",
          author: "fable",
        },
      });
      expect(editRes.isError).toBeFalsy();

      const valBefore = parseToolJson(await client.callTool({ name: "validate", arguments: {} }));
      const danglingBefore = valBefore.dangling_refs as Array<{ target_id: string; can_create_sheet: boolean }>;
      expect(danglingBefore.some((d) => d.target_id === "loc:harbor-pier" && d.can_create_sheet)).toBe(true);

      const createRes = await client.callTool({
        name: "create_entity",
        arguments: {
          type: "loc",
          id: "loc:harbor-pier",
          fields: { name: "Harbor Pier 4" },
          author: "arty",
        },
      });
      expect(createRes.isError).toBeFalsy();
      expect(parseToolJson(createRes).file_path).toBe("bible/locations/harbor-pier.md");

      const valAfter = parseToolJson(await client.callTool({ name: "validate", arguments: {} }));
      expect(valAfter.valid).toBe(true);
      expect((valAfter.dangling_refs as unknown[]).length).toBe(0);
    } finally {
      await close();
    }
  });

  it("manages note lifecycle without bumping story entity revisions", async () => {
    const repo = createTempRepo();
    const { client, close } = await connectInMemory(repo);
    try {
      const addRes = await client.callTool({
        name: "add_note",
        arguments: {
          anchors: [{ entity_id: "scene:overflow-grate", field_path: "body", quote: "iron grate" }],
          kind: "question",
          body: "Should the valve music swell here?",
          author: "beatrix",
          title: "valve music cue",
        },
      });
      expect(addRes.isError).toBeFalsy();
      const added = parseToolJson(addRes);
      const noteId = String(added.id);
      const notePath = join(repo, String(added.file_path));
      const origNoteBody = parseMarkdownFrontmatter(readFileSync(notePath, "utf8")).body;

      const replyRes = await client.callTool({
        name: "reply_note",
        arguments: { note_id: noteId, body: "Yes, bring in low brass.", author: "fable" },
      });
      expect(replyRes.isError).toBeFalsy();
      expect(parseMarkdownFrontmatter(readFileSync(notePath, "utf8")).body).toBe(origNoteBody);

      const resolveRes = await client.callTool({
        name: "resolve_note",
        arguments: {
          note_id: noteId,
          status: "resolved",
          author: "fable",
          change_set: "cs:20261229-001",
        },
      });
      expect(resolveRes.isError).toBeFalsy();
      expect(parseToolJson(resolveRes).status).toBe("resolved");

      const sceneAfter = parseToolJson(
        await client.callTool({ name: "get_entity", arguments: { id: "scene:overflow-grate" } }),
      );
      expect(sceneAfter.revision).toBe(1);
    } finally {
      await close();
    }
  });

  it("tracks per-agent review cursors and computes git-backed field diffs", async () => {
    const repo = createTempRepo();
    execFileSync("git", ["init"], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-m", "initial"], { cwd: repo, stdio: "ignore" });

    const { client, close } = await connectInMemory(repo);
    try {
      const markRes = await client.callTool({
        name: "mark_reviewed",
        arguments: { agent: "beatrix" },
      });
      expect(markRes.isError).toBeFalsy();

      const reviewsRaw = JSON.parse(readFileSync(join(repo, REVIEWS_FILE_PATH), "utf8"));
      expect(validateReviewsMap(reviewsRaw)).toEqual([]);

      const unrevAfterMark = parseToolJson(
        await client.callTool({ name: "list_unreviewed", arguments: { agent: "beatrix" } }),
      );
      expect(unrevAfterMark.count).toBe(0);

      const editRes = await client.callTool({
        name: "edit_field",
        arguments: {
          id: "scene:overflow-grate",
          field_path: "title",
          value: "Overflow Grate Revised",
          author: "eric",
        },
      });
      expect(editRes.isError).toBeFalsy();

      const changesData = parseToolJson(
        await client.callTool({
          name: "get_changes",
          arguments: { agent: "beatrix", entity_id: "scene:overflow-grate" },
        }),
      );
      expect(changesData.git_available).toBe(true);
      const diffs = changesData.diffs as Array<{
        baseline_source: string;
        field_deltas: Array<{ fieldPath: string; before: unknown; after: unknown }>;
      }>;
      expect(diffs[0].baseline_source).toBe("git");
      expect(
        diffs[0].field_deltas.some(
          (d) =>
            d.fieldPath === "title" &&
            d.before === "The Overflow Grate" &&
            d.after === "Overflow Grate Revised",
        ),
      ).toBe(true);
    } finally {
      await close();
    }
  });

  it("omits write tools in --readonly mode and enforces bearer token over Streamable HTTP", async () => {
    const repo = createTempRepo();
    const { client: roClient, close: closeRo } = await connectInMemory(repo, true);
    try {
      const listed = await roClient.listTools();
      const names = listed.tools.map((t) => t.name);
      expect(names).toContain("get_entity");
      expect(names).toContain("validate");
      expect(names).not.toContain("edit_field");
      expect(names).not.toContain("move_scene");
    } finally {
      await closeRo();
    }

    const secret = "test-bearer-secret-123";
    const ctx = new StoryRepoContext({ repoRoot: repo });
    const http = await startHttpServer({ ctx, host: "127.0.0.1", port: 0, token: secret });
    try {
      const health = await fetch(`http://127.0.0.1:${http.port}/health`);
      expect(health.status).toBe(200);

      const unauth = await fetch(http.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(unauth.status).toBe(401);

      const transport = new StreamableHTTPClientTransport(new URL(http.url), {
        requestInit: {
          headers: { Authorization: `Bearer ${secret}` },
        },
      });
      const httpClient = new Client({ name: "http-test-client", version: "0.1.0" });
      await httpClient.connect(transport);
      const res = await httpClient.callTool({
        name: "search",
        arguments: { query: "overflow" },
      });
      expect(res.isError).toBeFalsy();
      expect(parseToolJson(res).count).toBe(1);
      await httpClient.close();
    } finally {
      await http.close();
    }
  });

  it("limits the review token to read and note tools and rejects story edits", async () => {
    const repo = createTempRepo();
    const ctx = new StoryRepoContext({ repoRoot: repo });
    const fullToken = "full-access-token";
    const reviewToken = "review-only-token";
    const http = await startHttpServer({
      ctx,
      host: "127.0.0.1",
      port: 0,
      token: fullToken,
      reviewToken,
    });
    const reviewTools = [
      "add_note",
      "get_changes",
      "get_entity",
      "list_notes",
      "list_outline",
      "list_unreviewed",
      "mark_reviewed",
      "reply_note",
      "resolve_note",
      "search",
      "validate",
    ];
    try {
      const reviewer = await connectHttp(http.url, reviewToken);
      const reviewerTools = (await reviewer.listTools()).tools.map((t) => t.name).sort();
      expect(reviewerTools).toEqual(reviewTools);

      const before = snapshotRepo(repo);
      for (const name of ["edit_body", "edit_field", "move_scene", "create_entity"]) {
        const denied = await reviewer.callTool({
          name,
          arguments: {
            id: "scene:overflow-grate",
            scene_id: "scene:overflow-grate",
            field_path: "title",
            value: "Changed",
            new_body: "Changed prose.",
            expected_revision: 1,
            to_parent: "unplaced",
            to_index: 0,
            type: "char",
            author: "muse",
          },
        });
        expect(denied.isError).toBe(true);
        expect(parseToolJson(denied).code).toBe("PERMISSION_DENIED");
      }
      expect(snapshotRepo(repo)).toEqual(before);

      const noteRes = await reviewer.callTool({
        name: "add_note",
        arguments: {
          anchors: [{ entity_id: "scene:overflow-grate" }],
          kind: "review",
          body: "Pacing drags in the middle.",
          author: "muse",
        },
      });
      expect(noteRes.isError).toBeFalsy();
      expect(readFileSync(join(repo, String(parseToolJson(noteRes).file_path)), "utf8")).toContain(
        "Pacing drags in the middle.",
      );
      await reviewer.close();

      const editor = await connectHttp(http.url, fullToken);
      const editorTools = (await editor.listTools()).tools.map((t) => t.name);
      expect(editorTools).toHaveLength(reviewTools.length + 5);
      for (const name of [...reviewTools, "edit_body", "edit_field", "move_scene", "create_entity", "accept_suggestion"]) {
        expect(editorTools).toContain(name);
      }
      await editor.close();

      const wrong = await fetch(http.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: "Bearer wrong-token",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(wrong.status).toBe(401);
    } finally {
      await http.close();
    }
  });


  it("adds suggestion notes for reviewers, accepts them as author, and rejects via resolve_note", async () => {
    const repo = createTempRepo();
    const ctx = new StoryRepoContext({ repoRoot: repo });
    const fullToken = "full-access-token";
    const reviewToken = "review-only-token";
    const http = await startHttpServer({ ctx, host: "127.0.0.1", port: 0, token: fullToken, reviewToken });
    const scenePath = join(repo, "chapters", "sluice-gate", "scenes", "overflow-grate.md");
    try {
      const reviewer = await connectHttp(http.url, reviewToken);
      const missing = await reviewer.callTool({
        name: "add_note",
        arguments: {
          anchors: [{ entity_id: "scene:overflow-grate", field_path: "body", quote: "text that is not there" }],
          kind: "suggestion",
          body: "Nope.",
          author: "muse",
          proposed_text: "x",
          reason: "typo",
        },
      });
      expect(missing.isError).toBe(true);
      expect(parseToolJson(missing).code).toBe("QUOTE_NOT_FOUND");

      const added = await reviewer.callTool({
        name: "add_note",
        arguments: {
          anchors: [{ entity_id: "scene:overflow-grate", field_path: "body", quote: "iron grate" }],
          kind: "suggestion",
          body: "Capitalize? No: use a stronger verb.",
          author: "muse",
          proposed_text: "iron screen",
          reason: "clarity",
          severity: "low",
        },
      });
      expect(added.isError).toBeFalsy();
      const addedData = parseToolJson(added);
      const noteId = String(addedData.id);
      const noteRaw = readFileSync(join(repo, String(addedData.file_path)), "utf8");
      expect(noteRaw).toContain("kind: suggestion");
      expect(noteRaw).toContain("proposed_text: iron screen");
      expect(noteRaw).toContain("start:");

      const before = snapshotRepo(repo);
      const denied = await reviewer.callTool({
        name: "accept_suggestion",
        arguments: { note_id: noteId, author: "muse" },
      });
      expect(denied.isError).toBe(true);
      expect(parseToolJson(denied).code).toBe("PERMISSION_DENIED");
      expect(snapshotRepo(repo)).toEqual(before);
      await reviewer.close();

      const editor = await connectHttp(http.url, fullToken);
      const accepted = await editor.callTool({
        name: "accept_suggestion",
        arguments: { note_id: noteId, author: "eric" },
      });
      expect(accepted.isError).toBeFalsy();
      expect(parseToolJson(accepted).resolution).toBe("accepted");
      expect(readFileSync(scenePath, "utf8")).toContain("The iron screen groaned against the tide.");
      const resolvedRaw = readFileSync(join(repo, String(addedData.file_path)), "utf8");
      expect(resolvedRaw).toContain("status: resolved");
      expect(resolvedRaw).toContain("resolution: accepted");
      expect(resolvedRaw).toContain("resolved_by: eric");
      const pendingRaw = readFileSync(join(repo, PENDING_FILE_PATH), "utf8");
      expect(pendingRaw).toContain("suggested by muse");

      const second = await editor.callTool({
        name: "add_note",
        arguments: {
          anchors: [{ entity_id: "scene:overflow-grate", quote: "against the tide" }],
          kind: "suggestion",
          body: "Keep it.",
          author: "muse",
          proposed_text: "against the swell",
          reason: "voice",
        },
      });
      const secondId = String(parseToolJson(second).id);
      const rejected = await editor.callTool({
        name: "resolve_note",
        arguments: { note_id: secondId, status: "resolved", author: "eric", resolution: "rejected" },
      });
      expect(rejected.isError).toBeFalsy();
      expect(parseToolJson(rejected).resolution).toBe("rejected");
      expect(readFileSync(scenePath, "utf8")).toContain("against the tide");

      const stale = await editor.callTool({
        name: "add_note",
        arguments: {
          anchors: [{ entity_id: "scene:overflow-grate", quote: "iron screen" }],
          kind: "suggestion",
          body: "Again.",
          author: "muse",
          proposed_text: "iron grate",
          reason: "continuity",
        },
      });
      const staleId = String(parseToolJson(stale).id);
      writeFileSync(scenePath, readFileSync(scenePath, "utf8").replace("iron screen", "iron mesh"), "utf8");
      const staleAccept = await editor.callTool({
        name: "accept_suggestion",
        arguments: { note_id: staleId, author: "eric" },
      });
      expect(staleAccept.isError).toBe(true);
      expect(parseToolJson(staleAccept).code).toBe("SUGGESTION_STALE");
      expect(readFileSync(scenePath, "utf8")).toContain("iron mesh");
      await editor.close();
    } finally {
      await http.close();
    }
  });

  it("refuses to start when the review token equals the main token or the main token is missing", async () => {
    const ctx = new StoryRepoContext({ repoRoot: createTempRepo() });
    await expect(
      startHttpServer({ ctx, host: "127.0.0.1", port: 0, token: "same-token", reviewToken: "same-token" }),
    ).rejects.toThrow(/must differ/);
    await expect(
      startHttpServer({ ctx, host: "127.0.0.1", port: 0, reviewToken: "review-only-token" }),
    ).rejects.toThrow(/requires STORY_MCP_TOKEN/);
  });

  it("limits --notes-only to read and note tools", async () => {
    const repo = createTempRepo();
    const ctx = new StoryRepoContext({ repoRoot: repo, notesOnly: true });
    const server = createStoryMcpServer(ctx);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.1.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toContain("add_note");
      expect(names).not.toContain("edit_body");
      const before = snapshotRepo(repo);
      const denied = await client.callTool({
        name: "edit_body",
        arguments: { id: "scene:overflow-grate", new_body: "Changed.", expected_revision: 1, author: "muse" },
      });
      expect(parseToolJson(denied).code).toBe("PERMISSION_DENIED");
      expect(snapshotRepo(repo)).toEqual(before);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("rejects broad add_note bodies so each note holds one issue", async () => {
    expect(isNoteTooBroad("The valve music should swell here.")).toBe(false);
    expect(isNoteTooBroad("1. First\n2) Second\n- Third")).toBe(false);
    expect(isNoteTooBroad("1. First\n2. Second\n3. Third\n4. Fourth")).toBe(true);
    expect(isNoteTooBroad("x".repeat(1501))).toBe(true);

    const repo = createTempRepo();
    const { client, close } = await connectInMemory(repo);
    try {
      expect(client.getInstructions()).toContain("one issue per note");
      const addNote = (body: string) =>
        client.callTool({
          name: "add_note",
          arguments: { anchors: [{ entity_id: "scene:overflow-grate" }], kind: "review", body, author: "muse" },
        });
      expect((await addNote("Pacing drags in the middle.")).isError).toBeFalsy();
      const numbered = await addNote("Issues:\n1. Pacing\n2. Voice\n3. Continuity\n4. Typos");
      expect(numbered.isError).toBe(true);
      expect(parseToolJson(numbered).code).toBe("NOTE_TOO_BROAD");
      const long = await addNote("Long review. ".repeat(120));
      expect(long.isError).toBe(true);
      expect(parseToolJson(long).code).toBe("NOTE_TOO_BROAD");
    } finally {
      await close();
    }
  });
});
