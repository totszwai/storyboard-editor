import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { setNoteStatus } from "@storyboard-editor/notes";
import type { StoryRepoContext } from "../context.js";
import { errJson, normalizeAuthor, okJson } from "./helpers.js";

export function registerResolveNoteTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "resolve_note",
    {
      description:
        "Update a note's status to resolved, wontfix, or open, optionally linking a change-set ID.",
      inputSchema: {
        note_id: z.string().min(1).describe("Note ID, e.g. note:20261229-mira-motive."),
        status: z.enum(["resolved", "wontfix", "open"]).describe("Target note status."),
        author: z.string().min(1).describe("Agent ID changing the status."),
        change_set: z
          .string()
          .min(1)
          .optional()
          .describe("Optional change-set ID (cs:YYYYMMDD-NNN) that resolved the note."),
      },
    },
    async ({ note_id, status, author, change_set }) => {
      const index = ctx.loadIndex();
      const note = index.notes.find((n) => n.id === note_id);
      if (!note) {
        return errJson(`Note "${note_id}" not found.`, { code: "NOT_FOUND", note_id });
      }

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();

      let result;
      try {
        result = setNoteStatus(note, status, {
          resolvedByChangeSet: change_set,
        });
      } catch (err) {
        return errJson(err instanceof Error ? err.message : String(err), {
          code: "INVALID_NOTE",
        });
      }

      ctx.writeFileAtomic(result.file.path, result.file.content);
      const action = status === "open" ? "reopen" : status === "wontfix" ? "wontfix" : "resolve";
      ctx.appendPendingNote({
        noteId: result.note.id,
        filePath: result.file.path,
        action,
        author: cleanAuthor,
        before: { status: note.status },
        after: {
          status: result.note.status,
          ...(result.note.resolved_by_change_set
            ? { resolved_by_change_set: result.note.resolved_by_change_set }
            : {}),
        },
        timestamp: nowIso,
      });

      return okJson({
        id: result.note.id,
        file_path: result.file.path,
        status: result.note.status,
        ...(result.note.resolved_by_change_set
          ? { resolved_by_change_set: result.note.resolved_by_change_set }
          : {}),
      });
    },
  );
}
