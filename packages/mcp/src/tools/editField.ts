import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createSchemaValidator } from "@storyboard-editor/schema";
import { applyEntityEdit } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { setFieldByPath } from "../fieldPath.js";
import { checkExpectedRevision, errJson, normalizeAuthor, okJson } from "./helpers.js";

const MANAGED_FIELDS = new Set(["id", "revision", "updated_at", "updated_by"]);

export function registerEditFieldTool(server: McpServer, ctx: StoryRepoContext): void {
  const validator = createSchemaValidator();

  server.registerTool(
    "edit_field",
    {
      description:
        "Edit a single frontmatter field by dot-path. Preserves YAML key order and leaves prose body byte-for-byte unchanged, bumps revision, validates against schema, and records pending change.",
      inputSchema: {
        id: z.string().min(1).describe("Typed entity ID, e.g. scene:sluice-gate or char:mira."),
        field_path: z
          .string()
          .min(1)
          .describe("Dot-separated frontmatter path, e.g. title or visual_anchor.build or beats.0.summary."),
        value: z.unknown().describe("New JSON value for the field."),
        author: z.string().min(1).describe("Agent ID performing the edit, e.g. fable, beatrix, arty."),
        expected_revision: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Optional optimistic concurrency guard; rejects with REVISION_CONFLICT if current revision differs."),
      },
    },
    async ({ id, field_path, value, author, expected_revision }) => {
      if (field_path.trim() === "body") {
        return errJson('Use edit_body to modify markdown prose instead of edit_field("body").', {
          code: "INVALID_FIELD",
        });
      }
      const rootSegment = field_path.trim().split(".")[0];
      if (MANAGED_FIELDS.has(rootSegment)) {
        return errJson(`Field "${rootSegment}" is managed automatically and cannot be edited directly.`, {
          code: "INVALID_FIELD",
        });
      }

      const index = ctx.loadIndex();
      const entity = index.entitiesById.get(id);
      if (!entity) {
        return errJson(`Entity "${id}" not found.`, { code: "NOT_FOUND", id });
      }

      const conflict = checkExpectedRevision(entity, expected_revision);
      if (conflict) return conflict;

      let nextData: Record<string, unknown>;
      try {
        const applied = setFieldByPath(entity.data, field_path, value);
        nextData = applied.nextData;
      } catch (err) {
        return errJson(err instanceof Error ? err.message : String(err), { code: "INVALID_PATH" });
      }

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();
      const editResult = applyEntityEdit(entity, nextData, {
        author: cleanAuthor,
        nowIso,
      });

      const schemaIssues = validator.validate(entity.kind, editResult.nextData);
      if (schemaIssues.length > 0) {
        return errJson("Edit rejected by schema validation.", {
          code: "SCHEMA_INVALID",
          issues: schemaIssues,
        });
      }

      ctx.writeFileAtomic(editResult.file.path, editResult.file.content);
      ctx.appendPendingEdit({
        entityId: entity.id,
        filePath: entity.path,
        beforeData: entity.data,
        afterData: editResult.nextData,
        baseRevision: editResult.baseRevision,
        newRevision: editResult.newRevision,
        author: cleanAuthor,
        timestamp: nowIso,
      });

      return okJson({
        id: entity.id,
        file_path: entity.path,
        field_path: field_path.trim(),
        base_revision: editResult.baseRevision,
        new_revision: editResult.newRevision,
        updated_at: nowIso,
        updated_by: cleanAuthor,
      });
    },
  );
}
