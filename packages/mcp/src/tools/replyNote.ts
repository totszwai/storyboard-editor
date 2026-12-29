import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { replyToNote } from "@storyboard-editor/notes";
import type { StoryRepoContext } from "../context.js";
import { errJson, normalizeAuthor, okJson } from "./helpers.js";

export function registerReplyNoteTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "reply_note",
    {
      description:
        "Append a reply to an existing note in .notes/, leaving the note's markdown body byte-for-byte unchanged.",
      inputSchema: {
        note_id: z.string().min(1).describe("Note ID, e.g. note:20261229-mira-motive."),
        body: z.string().min(1).describe("Reply text."),
        author: z.string().min(1).describe("Agent ID replying, e.g. fable, beatrix, arty."),
      },
    },
    async ({ note_id, body, author }) => {
      const index = ctx.loadIndex();
      const note = index.notes.find((n) => n.id === note_id);
      if (!note) {
        return errJson(`Note "${note_id}" not found.`, { code: "NOT_FOUND", note_id });
      }

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();

      let result;
      try {
        result = replyToNote(note, {
          author: cleanAuthor,
          body,
          createdAt: nowIso,
        });
      } catch (err) {
        return errJson(err instanceof Error ? err.message : String(err), {
          code: "INVALID_NOTE",
        });
      }

      ctx.writeFileAtomic(result.file.path, result.file.content);
      ctx.appendPendingNote({
        noteId: result.note.id,
        filePath: result.file.path,
        action: "reply",
        author: cleanAuthor,
        before: { reply_count: note.replies.length },
        after: { reply_count: result.note.replies.length },
        timestamp: nowIso,
      });

      return okJson({
        id: result.note.id,
        file_path: result.file.path,
        reply_count: result.note.replies.length,
        latest_reply: result.note.replies[result.note.replies.length - 1],
      });
    },
  );
}
