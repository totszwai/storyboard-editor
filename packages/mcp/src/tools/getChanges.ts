import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  computeEntityDiff,
  assignReviewKeys,
  getParticipantCursor,
  type EntityDiffSummary,
  type ReviewEntitySnapshot,
} from "@storyboard-editor/changes";
import type { StoryRepoContext } from "../context.js";
import { getEntityBaselineFromGit, isGitRepo } from "../gitBaseline.js";
import { errJson, getEntityRevision, okJson } from "./helpers.js";

export function registerGetChangesTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "get_changes",
    {
      description:
        "Compute field-level and prose diffs since an agent's last reviewed revision, using git history when available.",
      inputSchema: {
        agent: z.string().min(1).describe("Agent ID, e.g. fable, beatrix, or arty."),
        entity_id: z
          .string()
          .min(1)
          .optional()
          .describe("Optional entity ID to scope the diff to a single entity."),
      },
    },
    async ({ agent, entity_id }) => {
      const agentId = agent.trim();
      const index = ctx.loadIndex();
      const reviews = ctx.loadReviews();
      const pending = ctx.loadPending();
      const hasGit = await isGitRepo(ctx.repoRoot);

      const allEntities = Array.from(index.entitiesByKey.values()).filter((entity) => entity.id);
      const targets = entity_id
        ? allEntities.filter((entity) => entity.id === entity_id)
        : allEntities;

      if (entity_id && targets.length === 0) {
        return errJson(`Entity "${entity_id}" not found.`, { code: "NOT_FOUND", id: entity_id });
      }

      const snapshots: ReviewEntitySnapshot[] = allEntities.map((entity) => {
        const legacy =
          typeof entity.data.last_reviewed_revision === "number"
            ? entity.data.last_reviewed_revision
            : undefined;
        return {
          id: entity.id,
          kind: entity.kind,
          title: entity.title,
          path: entity.path,
          revision: getEntityRevision(entity),
          data: entity.data,
          body: entity.body,
          ...(legacy !== undefined ? { legacyLastReviewedRevision: legacy } : {}),
        };
      });
      assignReviewKeys(snapshots);
      const reviewKeysByPath = new Map(snapshots.map((snapshot) => [snapshot.path, snapshot.reviewKey]));

      const diffs: EntityDiffSummary[] = [];
      for (const entity of targets) {
        const currentRev = getEntityRevision(entity);
        const legacy =
          typeof entity.data.last_reviewed_revision === "number"
            ? entity.data.last_reviewed_revision
            : undefined;
        const snapshot: ReviewEntitySnapshot = {
          id: entity.id,
          kind: entity.kind,
          title: entity.title,
          path: entity.path,
          revision: currentRev,
          data: entity.data,
          body: entity.body,
          reviewKey: reviewKeysByPath.get(entity.path),
          ...(legacy !== undefined ? { legacyLastReviewedRevision: legacy } : {}),
        };
        const cursor = getParticipantCursor(reviews, agentId, snapshot);
        if (!entity_id && currentRev <= cursor.revision) continue;

        const baseline =
          hasGit && cursor.revision > 0
            ? await getEntityBaselineFromGit(ctx.repoRoot, entity.path, cursor.revision)
            : undefined;

        diffs.push(computeEntityDiff(snapshot, cursor.revision, baseline));
      }

      const pendingItems = entity_id
        ? pending.items.filter((item) => item.entity_id === entity_id)
        : pending.items;

      return okJson({
        agent: agentId,
        git_available: hasGit,
        count: diffs.length,
        diffs: diffs.map((d) => ({
          entity_id: d.entity.id,
          kind: d.entity.kind,
          title: d.entity.title,
          file_path: d.entity.path,
          revision: d.entity.revision,
          cursor_revision: d.cursorRevision,
          baseline_source: d.baselineSource,
          field_deltas: d.fieldDeltas,
          body_changed: d.bodyChanged,
          body_diff_lines: d.bodyDiffLines,
        })),
        pending_items: pendingItems,
        review_flags: pending.reviewFlags,
      });
    },
  );
}
