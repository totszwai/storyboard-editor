import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { assignReviewKeys, markEntitiesReviewed, validateReviewsMap, type ReviewEntitySnapshot } from "@storyboard-editor/changes";
import type { StoryRepoContext } from "../context.js";
import { errJson, getEntityRevision, okJson } from "./helpers.js";

export function registerMarkReviewedTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "mark_reviewed",
    {
      description:
        "Advance an agent's review cursor in .story-editor/reviews.json for specific entity IDs (or all entities if omitted).",
      inputSchema: {
        agent: z.string().min(1).describe("Agent ID, e.g. fable, beatrix, or arty."),
        entity_ids: z
          .array(z.string().min(1))
          .optional()
          .describe("Entity IDs to mark reviewed. If omitted, marks every entity in the repo at its current revision."),
      },
    },
    async ({ agent, entity_ids }) => {
      const agentId = agent.trim();
      if (!agentId) return errJson("agent must be a non-empty string.");

      const index = ctx.loadIndex();
      const missing: string[] = [];
      const entities: ReviewEntitySnapshot[] = Array.from(index.entitiesByKey.values())
        .filter((entity) => entity.id)
        .map((entity) => ({
          id: entity.id,
          kind: entity.kind,
          title: entity.title,
          path: entity.path,
          revision: getEntityRevision(entity),
          data: entity.data,
          body: entity.body,
        }));
      assignReviewKeys(entities);

      let targets = entities;
      if (entity_ids && entity_ids.length > 0) {
        targets = [];
        for (const id of entity_ids) {
          // A series id also selects series-scoped files (art manifest, audio bible) that reuse it.
          const matches = entities.filter((entity) => entity.id === id || entity.reviewKey === id);
          if (matches.length === 0) missing.push(id);
          targets.push(...matches.filter((match) => !targets.includes(match)));
        }
        if (missing.length > 0) {
          return errJson(`Unknown entity ID(s): ${missing.join(", ")}`, {
            code: "NOT_FOUND",
            missing,
          });
        }
      }

      const nowIso = new Date().toISOString();
      const current = ctx.loadReviews();
      const updated = markEntitiesReviewed(current, agentId, targets, nowIso);
      const issues = validateReviewsMap(updated);
      if (issues.length > 0) {
        return errJson("Updated reviews.json failed schema validation.", {
          code: "SCHEMA_INVALID",
          issues,
        });
      }

      ctx.saveReviews(updated);
      return okJson({
        agent: agentId,
        reviewed_at: nowIso,
        updated_count: targets.length,
        entities: targets,
      });
    },
  );
}
