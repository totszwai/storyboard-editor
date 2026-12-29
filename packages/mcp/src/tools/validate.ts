import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { groupProblems, validateStoryIndex } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { errJson, okJson } from "./helpers.js";

export function registerValidateTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "validate",
    {
      description:
        "Run schema and graph validation across the story repo (or one entity), grouping dangling references by missing target.",
      inputSchema: {
        entity_id: z
          .string()
          .min(1)
          .optional()
          .describe("Optional entity ID to restrict validation output to that entity."),
      },
    },
    async ({ entity_id }) => {
      const index = ctx.loadIndex();
      let entityPathFilter: string | undefined;
      if (entity_id) {
        const entity = index.entitiesById.get(entity_id);
        if (!entity) {
          return errJson(`Entity "${entity_id}" not found.`, { code: "NOT_FOUND", id: entity_id });
        }
        entityPathFilter = entity.path;
      }

      const allIssues = validateStoryIndex(index);
      const issues = entityPathFilter
        ? allIssues.filter((issue) => issue.entityPath === entityPathFilter)
        : allIssues;
      const grouped = groupProblems(issues);

      return okJson({
        valid: grouped.totalErrors === 0,
        total_errors: grouped.totalErrors,
        total_warnings: grouped.totalWarnings,
        dangling_refs: grouped.danglingGroups.map((group) => ({
          target_id: group.targetId,
          prefix: group.prefix,
          can_create_sheet: group.canCreateSheet,
          count: group.count,
          sources: group.issues.map((i) => ({
            entity_path: i.entityPath,
            field_path: i.fieldPath ?? null,
            message: i.message,
          })),
        })),
        file_problems: grouped.fileGroups.map((fileGroup) => ({
          entity_path: fileGroup.entityPath,
          error_count: fileGroup.errorCount,
          warning_count: fileGroup.warningCount,
          issues: fileGroup.issues.map((i) => ({
            source: i.source,
            severity: i.severity,
            field_path: i.fieldPath ?? null,
            message: i.message,
          })),
        })),
      });
    },
  );
}
