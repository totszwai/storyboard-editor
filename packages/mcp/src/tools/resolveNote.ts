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
        resolution: z
          .enum(["rejected"])
          .optional()
          .describe("Suggestions only: reject the suggestion (resolving a suggestion defaults to rejected). Use accept_suggestion to accept."),
      },
    },
    async ({ note_id, status, author, change_set, resolution }) => {
      const index = ctx.loadIndex();
      const note = index.notes.find((n) => n.id === note_id);
      if (!note) {
        return errJson(`Note "${note_id}" not found.`, { code: "NOT_FOUND", note_id });
      }

      if (resolution && (note.kind !== "suggestion" || status !== "resolved")) {
        return errJson("resolution is only valid when resolving a suggestion note.", {
          code: "INVALID_RESOLUTION",
          note_id,
        });
      }

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();
      const suggestionResolution =
        note.kind === "suggestion" && status === "resolved" ? ("rejected" as const) : undefined;

      let result;
      try {
        result = setNoteStatus(note, status, {
          resolvedByChangeSet: change_set,
          resolution: suggestionResolution,
          resolvedBy: status === "open" ? undefined : cleanAuthor,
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
        ...(suggestionResolution ? { resolution: suggestionResolution, resolved_by: cleanAuthor } : {}),
      });
    },
  );
}
