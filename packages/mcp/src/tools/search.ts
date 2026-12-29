import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { searchEntitiesFuzzy } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { getEntityRevision, okJson } from "./helpers.js";

const TYPE_ALIASES: Record<string, string> = {
  char: "character",
  loc: "location",
  ch: "chapter",
};

export function registerSearchTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "search",
    {
      description: "Fuzzy search story entities by title, name, aliases, ID, or path.",
      inputSchema: {
        query: z.string().describe("Search query string (empty returns top entities)."),
        type: z
          .string()
          .optional()
          .describe("Optional entity kind or prefix filter, e.g. scene, character/char, location/loc, faction, mech, prop, chapter/ch."),
        limit: z.number().int().min(1).max(200).optional().describe("Max results (default 20)."),
      },
    },
    async ({ query, type, limit }) => {
      const index = ctx.loadIndex();
      const normalizedType = type ? (TYPE_ALIASES[type.toLowerCase()] ?? type.toLowerCase()) : undefined;
      const candidates = Array.from(index.entitiesByKey.values()).filter((entity) => {
        if (!normalizedType) return true;
        return entity.kind.toLowerCase() === normalizedType;
      });
      const matches = searchEntitiesFuzzy(candidates, query, limit ?? 20);
      return okJson({
        count: matches.length,
        results: matches.map(({ entity, score }) => ({
          id: entity.id,
          kind: entity.kind,
          title: entity.title,
          file_path: entity.path,
          revision: getEntityRevision(entity),
          score: Math.round(score * 100) / 100,
        })),
      });
    },
  );
}
