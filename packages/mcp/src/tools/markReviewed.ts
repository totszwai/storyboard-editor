import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { markEntitiesReviewed, validateReviewsMap } from "@storyboard-editor/changes";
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
      const targets: { id: string; revision: number }[] = [];

      if (entity_ids && entity_ids.length > 0) {
        for (const id of entity_ids) {
          const entity = index.entitiesById.get(id);
          if (!entity) {
            missing.push(id);
          } else {
            targets.push({ id: entity.id, revision: getEntityRevision(entity) });
          }
        }
        if (missing.length > 0) {
          return errJson(`Unknown entity ID(s): ${missing.join(", ")}`, {
            code: "NOT_FOUND",
            missing,
          });
        }
      } else {
        for (const entity of index.entitiesById.values()) {
          targets.push({ id: entity.id, revision: getEntityRevision(entity) });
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
