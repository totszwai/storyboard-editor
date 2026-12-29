import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveSceneProse } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { extractFields } from "../fieldPath.js";
import { errJson, getEntityRevision, okJson } from "./helpers.js";

const BODY_PREVIEW_CHARS = 300;

export function registerGetEntityTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "get_entity",
    {
      description:
        "Read a story entity by ID. Pass fields to fetch only specific frontmatter paths and save tokens; pass include_body: true for full prose.",
      inputSchema: {
        id: z.string().min(1).describe("Typed entity ID, e.g. scene:sluice-gate or char:mira."),
        fields: z
          .array(z.string().min(1))
          .optional()
          .describe("Optional dot-paths to extract from frontmatter instead of returning all fields."),
        include_body: z
          .boolean()
          .optional()
          .describe("When true, include the full markdown body / resolved prose."),
      },
    },
    async ({ id, fields, include_body }) => {
      const index = ctx.loadIndex();
      const entity = index.entitiesById.get(id);
      if (!entity) {
        return errJson(`Entity "${id}" not found.`, { code: "NOT_FOUND", id });
      }

      const data = fields && fields.length > 0 ? extractFields(entity.data, fields) : entity.data;
      const prose = entity.kind === "scene" ? resolveSceneProse(entity, index) : null;
      const fullBody = prose ? prose.prose : entity.body;
      const trimmedPreview = fullBody.trim();
      const bodyPreview =
        trimmedPreview.length > BODY_PREVIEW_CHARS
          ? `${trimmedPreview.slice(0, BODY_PREVIEW_CHARS)}...`
          : trimmedPreview;

      const payload: Record<string, unknown> = {
        id: entity.id,
        kind: entity.kind,
        title: entity.title,
        file_path: entity.path,
        revision: getEntityRevision(entity),
        data,
        body_preview: bodyPreview,
        open_note_count: index.openNoteCountByEntityId.get(entity.id) ?? 0,
      };
      if (prose) {
        payload.prose_path = prose.sourcePath;
        payload.prose_missing = prose.missing;
      }
      if (include_body) {
        payload.body = fullBody;
      }
      return okJson(payload);
    },
  );
}
