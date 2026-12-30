import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { assignReviewKeys, findUnreviewedEntities, type ReviewEntitySnapshot } from "@storyboard-editor/changes";
import type { StoryRepoContext } from "../context.js";
import { getEntityRevision, okJson } from "./helpers.js";

export function registerListUnreviewedTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "list_unreviewed",
    {
      description:
        "List entities whose current revision is greater than the given agent's cursor in .story-editor/reviews.json.",
      inputSchema: {
        agent: z.string().min(1).describe("Agent ID, e.g. fable, beatrix, or arty."),
      },
    },
    async ({ agent }) => {
      const index = ctx.loadIndex();
      const reviews = ctx.loadReviews();
      const snapshots: ReviewEntitySnapshot[] = [];
      for (const entity of index.entitiesByKey.values()) {
        const legacy =
          typeof entity.data.last_reviewed_revision === "number"
            ? entity.data.last_reviewed_revision
            : undefined;
        snapshots.push({
          id: entity.id,
          kind: entity.kind,
          title: entity.title,
          path: entity.path,
          revision: getEntityRevision(entity),
          data: entity.data,
          body: entity.body,
          ...(legacy !== undefined ? { legacyLastReviewedRevision: legacy } : {}),
        });
      }

      assignReviewKeys(snapshots);
      const unreviewed = findUnreviewedEntities(snapshots, reviews, agent.trim());
      unreviewed.sort((a, b) => a.entity.id.localeCompare(b.entity.id));

      return okJson({
        agent: agent.trim(),
        count: unreviewed.length,
        entities: unreviewed.map((item) => ({
          id: item.entity.id,
          review_key: item.entity.reviewKey ?? item.entity.id,
          kind: item.entity.kind,
          title: item.entity.title,
          file_path: item.entity.path,
          revision: item.entity.revision,
          last_reviewed_revision: item.cursorRevision,
          cursor_source: item.cursorSource,
        })),
      });
    },
  );
}
