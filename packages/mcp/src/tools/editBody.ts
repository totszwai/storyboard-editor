import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createSchemaValidator } from "@storyboard-editor/schema";
import { applyEntityEdit, normalizeRepoPath, resolveProseFilePath } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { checkExpectedRevision, errJson, normalizeAuthor, okJson } from "./helpers.js";

export function registerEditBodyTool(server: McpServer, ctx: StoryRepoContext): void {
  const validator = createSchemaValidator();

  server.registerTool(
    "edit_body",
    {
      description:
        "Replace an entity's markdown prose body with optimistic concurrency (expected_revision required). Handles external prose_file scenes automatically.",
      inputSchema: {
        id: z.string().min(1).describe("Typed entity ID, e.g. scene:sluice-gate."),
        new_body: z.string().describe("Replacement markdown prose body."),
        expected_revision: z
          .number()
          .int()
          .min(0)
          .describe("Required optimistic concurrency revision guard."),
        author: z.string().min(1).describe("Agent ID performing the edit, e.g. fable."),
      },
    },
    async ({ id, new_body, expected_revision, author }) => {
      const index = ctx.loadIndex();
      const entity = index.entitiesById.get(id);
      if (!entity) {
        return errJson(`Entity "${id}" not found.`, { code: "NOT_FOUND", id });
      }
      if (entity.isJson) {
        return errJson(`Entity "${id}" is a JSON file and has no markdown body.`, {
          code: "INVALID_ENTITY",
        });
      }

      const conflict = checkExpectedRevision(entity, expected_revision);
      if (conflict) return conflict;

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();

      const proseFileField =
        entity.kind === "scene" && typeof entity.data.prose_file === "string"
          ? entity.data.prose_file.trim()
          : "";
      const resolvedProsePath = proseFileField
        ? resolveProseFilePath(entity.path, proseFileField, index)
        : null;
      // A prose_file pointing at the scene card itself is inline prose, not an external file.
      const externalProsePath =
        resolvedProsePath && normalizeRepoPath(resolvedProsePath) !== normalizeRepoPath(entity.path)
          ? resolvedProsePath
          : null;

      if (externalProsePath) {
        const beforeProse = index.files.get(externalProsePath)?.content ?? "";
        const editResult = applyEntityEdit(entity, entity.data, {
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
        ctx.writeFileAtomic(externalProsePath, new_body);
        ctx.writeFileAtomic(editResult.file.path, editResult.file.content);
        ctx.appendPendingEdit({
          entityId: entity.id,
          filePath: externalProsePath,
          beforeData: entity.data,
          afterData: editResult.nextData,
          beforeBody: beforeProse,
          afterBody: new_body,
          baseRevision: editResult.baseRevision,
          newRevision: editResult.newRevision,
          author: cleanAuthor,
          timestamp: nowIso,
        });
        return okJson({
          id: entity.id,
          file_path: entity.path,
          prose_path: externalProsePath,
          base_revision: editResult.baseRevision,
          new_revision: editResult.newRevision,
          updated_at: nowIso,
          updated_by: cleanAuthor,
        });
      }

      const normalizedBody = new_body.startsWith("\n") || new_body.length === 0 ? new_body : `\n${new_body}`;
      const editResult = applyEntityEdit(entity, entity.data, {
        author: cleanAuthor,
        nowIso,
        nextBody: normalizedBody,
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
        beforeBody: entity.body,
        afterBody: normalizedBody,
        baseRevision: editResult.baseRevision,
        newRevision: editResult.newRevision,
        author: cleanAuthor,
        timestamp: nowIso,
      });

      return okJson({
        id: entity.id,
        file_path: entity.path,
        base_revision: editResult.baseRevision,
        new_revision: editResult.newRevision,
        updated_at: nowIso,
        updated_by: cleanAuthor,
      });
    },
  );
}
