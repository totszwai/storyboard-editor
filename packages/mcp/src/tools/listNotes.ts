import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { StoryRepoContext } from "../context.js";
import { okJson } from "./helpers.js";

export function registerListNotesTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "list_notes",
    {
      description: "List agent/human review notes from .notes/, optionally filtered by entity_id and/or status.",
      inputSchema: {
        entity_id: z.string().min(1).optional().describe("Filter notes anchored to this entity ID."),
        status: z
          .enum(["open", "resolved", "wontfix"])
          .optional()
          .describe("Filter notes by lifecycle status."),
      },
    },
    async ({ entity_id, status }) => {
      const index = ctx.loadIndex();
      let notes = entity_id ? (index.notesByEntityId.get(entity_id) ?? []) : index.notes;
      if (status) {
        notes = notes.filter((note) => note.status === status);
      }
      return okJson({
        count: notes.length,
        notes: notes.map((note) => ({
          id: note.id,
          file_path: note.path,
          author: note.author,
          created_at: note.created_at,
          kind: note.kind,
          status: note.status,
          anchors: note.anchors,
          replies: note.replies,
          ...(note.resolved_by_change_set
            ? { resolved_by_change_set: note.resolved_by_change_set }
            : {}),
          body: note.body.trim(),
          ...(Array.isArray(note.data.read_by) ? { read_by: note.data.read_by } : {}),
          ...(note.kind === "suggestion"
            ? {
                proposed_text: note.data.proposed_text,
                reason: note.data.reason,
                ...(note.data.severity ? { severity: note.data.severity } : {}),
                ...(note.data.resolution ? { resolution: note.data.resolution } : {}),
                ...(note.data.resolved_by ? { resolved_by: note.data.resolved_by } : {}),
              }
            : {}),
        })),
      });
    },
  );
}
