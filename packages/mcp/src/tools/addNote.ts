import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createNote } from "@storyboard-editor/notes";
import type { StoryRepoContext } from "../context.js";
import { errJson, normalizeAuthor, okJson } from "./helpers.js";

const anchorSchema = z.object({
  entity_id: z.string().min(1),
  field_path: z.string().min(1).optional(),
  quote: z.string().min(1).optional(),
});

function deriveNoteTitle(title: string | undefined, body: string, firstEntityId: string): string {
  if (title && title.trim()) return title.trim();
  const firstLine = body.trim().split(/\r?\n/)[0] ?? "";
  const words = firstLine.split(/\s+/).slice(0, 6).join(" ").trim();
  return words || firstEntityId.replace(/:/g, "-");
}

export function registerAddNoteTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "add_note",
    {
      description:
        "Create a new review note in .notes/<slug>.md anchored to one or more entities. Does not bump story entity revisions.",
      inputSchema: {
        anchors: z.array(anchorSchema).min(1).describe("One or more entity/field/quote anchors."),
        kind: z.enum(["review", "question", "idea", "decision"]).describe("Note kind."),
        body: z.string().min(1).describe("Markdown body of the note."),
        author: z.string().min(1).describe("Agent ID creating the note, e.g. fable, beatrix, arty."),
        title: z.string().optional().describe("Optional short title used for the note filename slug."),
      },
    },
    async ({ anchors, kind, body, author, title }) => {
      const index = ctx.loadIndex();
      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();
      const noteTitle = deriveNoteTitle(title, body, anchors[0].entity_id);

      let result;
      try {
        result = createNote(
          {
            title: noteTitle,
            author: cleanAuthor,
            kind,
            anchors,
            body,
            createdAt: nowIso,
          },
          index.notes,
        );
      } catch (err) {
        return errJson(err instanceof Error ? err.message : String(err), {
          code: "INVALID_NOTE",
        });
      }

      ctx.writeFileAtomic(result.file.path, result.file.content);
      ctx.appendPendingNote({
        noteId: result.note.id,
        filePath: result.file.path,
        action: "create",
        author: cleanAuthor,
        before: null,
        after: { status: result.note.status, kind: result.note.kind },
        timestamp: nowIso,
      });

      return okJson({
        id: result.note.id,
        file_path: result.file.path,
        status: result.note.status,
        kind: result.note.kind,
        created_at: result.note.created_at,
        anchors: result.note.anchors,
      });
    },
  );
}
