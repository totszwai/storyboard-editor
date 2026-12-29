import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { moveScene } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { checkExpectedRevision, errJson, normalizeAuthor, okJson } from "./helpers.js";

export function registerMoveSceneTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "move_scene",
    {
      description:
        "Move a scene to a chapter (or unplaced) at a 0-based index. Rewrites scene_order and chapter_id, regenerates draft.md, and records cross-chapter review_flags.",
      inputSchema: {
        scene_id: z.string().min(1).describe("Scene ID, e.g. scene:sluice-gate."),
        to_parent: z
          .string()
          .min(1)
          .describe('Destination chapter ID (e.g. ch:flood-line) or "unplaced".'),
        to_index: z.number().int().min(0).describe("0-based target index within the destination chapter."),
        author: z.string().min(1).describe("Agent ID performing the move, e.g. fable."),
        expected_revision: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Optional optimistic concurrency guard on the scene entity."),
      },
    },
    async ({ scene_id, to_parent, to_index, author, expected_revision }) => {
      const index = ctx.loadIndex();
      const scene = index.entitiesById.get(scene_id);
      if (!scene || scene.kind !== "scene") {
        return errJson(`Scene "${scene_id}" not found.`, { code: "NOT_FOUND", scene_id });
      }

      const conflict = checkExpectedRevision(scene, expected_revision);
      if (conflict) return conflict;

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();

      let result;
      try {
        result = moveScene(index, {
          sceneId: scene_id,
          toChapterId: to_parent,
          toIndex: to_index,
          author: cleanAuthor,
          nowIso,
        });
      } catch (err) {
        return errJson(err instanceof Error ? err.message : String(err), { code: "MOVE_FAILED" });
      }

      ctx.writeVirtualFiles(result.updatedFiles);
      ctx.appendPendingMove({
        entityId: result.move.entity_id,
        filePath: result.move.file_path,
        fromParent: result.move.from_parent,
        toParent: result.move.to_parent,
        fromIndex: result.move.from_index,
        toIndex: result.move.to_index,
        author: cleanAuthor,
        timestamp: nowIso,
      });

      return okJson({
        move: result.move,
        review_flags: result.reviewFlags,
        updated_files: result.updatedFiles.map((f) => f.path),
      });
    },
  );
}
