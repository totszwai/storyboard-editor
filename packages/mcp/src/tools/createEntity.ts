import { existsSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createSchemaValidator, parseEntityId, type EntityKind } from "@storyboard-editor/schema";
import { buildStubSheet, type CreatableStubPrefix } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { errJson, normalizeAuthor, okJson } from "./helpers.js";

const TYPE_TO_PREFIX: Record<string, CreatableStubPrefix> = {
  char: "char",
  character: "char",
  loc: "loc",
  location: "loc",
  faction: "faction",
  mech: "mech",
  prop: "prop",
};

const PREFIX_TO_KIND: Record<CreatableStubPrefix, EntityKind> = {
  char: "character",
  loc: "location",
  faction: "faction",
  mech: "mech",
  prop: "prop",
};

export function registerCreateEntityTool(server: McpServer, ctx: StoryRepoContext): void {
  const validator = createSchemaValidator();

  server.registerTool(
    "create_entity",
    {
      description:
        "Create a new character, location, faction, mech, or prop sheet using the standard stub template, merged with optional fields and schema-validated.",
      inputSchema: {
        type: z
          .enum(["char", "character", "loc", "location", "faction", "mech", "prop"])
          .describe("Entity type to create."),
        id: z
          .string()
          .min(1)
          .describe("Typed ID (e.g. char:mira) or bare slug (e.g. mira) matching type."),
        fields: z
          .record(z.unknown())
          .optional()
          .describe("Optional frontmatter fields merged onto the stub defaults."),
        body: z.string().optional().describe("Optional markdown body below frontmatter."),
        author: z.string().min(1).describe("Agent ID creating the entity, e.g. fable or arty."),
      },
    },
    async ({ type, id, fields, body, author }) => {
      const prefix = TYPE_TO_PREFIX[type];
      const fullId = id.includes(":") ? id.trim() : `${prefix}:${id.trim()}`;
      const parsed = parseEntityId(fullId);
      if (!parsed || parsed.prefix !== prefix) {
        return errJson(
          `Invalid entity ID "${id}" for type "${type}". Expected "${prefix}:<slug>".`,
          { code: "INVALID_ID" },
        );
      }

      const index = ctx.loadIndex();
      if (index.entitiesById.has(parsed.baseId)) {
        return errJson(`Entity "${parsed.baseId}" already exists.`, {
          code: "ALREADY_EXISTS",
          id: parsed.baseId,
        });
      }

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();
      const built = buildStubSheet(parsed.baseId, cleanAuthor, {
        nowIso,
        fields,
        body,
      });
      if (!built) {
        return errJson(`Cannot create stub sheet for "${parsed.baseId}".`, {
          code: "INVALID_TYPE",
        });
      }

      const absPath = ctx.resolveSafePath(built.file.path);
      if (existsSync(absPath)) {
        return errJson(`File "${built.file.path}" already exists.`, {
          code: "ALREADY_EXISTS",
          file_path: built.file.path,
        });
      }

      const kind = PREFIX_TO_KIND[prefix];
      const schemaIssues = validator.validate(kind, built.data);
      if (schemaIssues.length > 0) {
        return errJson("New entity failed schema validation.", {
          code: "SCHEMA_INVALID",
          issues: schemaIssues,
        });
      }

      ctx.writeFileAtomic(built.file.path, built.file.content);
      ctx.appendPendingEdit({
        entityId: parsed.baseId,
        filePath: built.file.path,
        beforeData: {},
        afterData: built.data,
        baseRevision: 0,
        newRevision: 1,
        author: cleanAuthor,
        timestamp: nowIso,
      });

      return okJson({
        id: parsed.baseId,
        kind,
        file_path: built.file.path,
        revision: 1,
        data: built.data,
      });
    },
  );
}
