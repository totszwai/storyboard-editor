import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  buildSuggestionContext,
  createNote,
  getSuggestionTarget,
  matchSuggestionQuote,
  SUGGESTION_REASONS,
  SUGGESTION_SEVERITIES,
  type SuggestionReason,
  type SuggestionSeverity,
} from "@storyboard-editor/notes";
import type { NoteAnchor } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { errJson, normalizeAuthor, okJson } from "./helpers.js";

const anchorSchema = z.object({
  entity_id: z.string().min(1),
  field_path: z.string().min(1).optional(),
  quote: z.string().min(1).optional(),
  start: z.number().int().min(0).optional(),
  end: z.number().int().min(0).optional(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
});

function deriveNoteTitle(title: string | undefined, body: string, firstEntityId: string): string {
  if (title && title.trim()) return title.trim();
  const firstLine = body.trim().split(/\r?\n/)[0] ?? "";
  const words = firstLine.split(/\s+/).slice(0, 6).join(" ").trim();
  return words || firstEntityId.replace(/:/g, "-");
}

const LIST_ITEM_PATTERN = /^\s*(\d+[.)]|[-*])\s+/gm;
const MAX_LIST_ITEMS = 3;
const MAX_BODY_LENGTH = 1500;

export function isNoteTooBroad(body: string): boolean {
  const listItemCount = body.match(LIST_ITEM_PATTERN)?.length ?? 0;
  return listItemCount > MAX_LIST_ITEMS || body.length > MAX_BODY_LENGTH;
}

export function registerAddNoteTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "add_note",
    {
      description:
        "Create a new review note in .notes/<slug>.md anchored to one or more entities. Does not bump story entity revisions. " +
          "Write one issue per note, anchored to the exact quote it concerns. Use kind=suggestion with proposed_text whenever there is a concrete fix. " +
          "An issue spanning a whole scene becomes a plain review or question note anchored to the closest quote, with no proposed_text. " +
          "Write at most one short summary note per review, holding only the verdict and never a list of issues. " +
          "Notes listing more than 3 items or longer than 1500 characters are rejected. " +
          "kind=suggestion proposes replacement wording (proposed_text, reason) for an exact quote in the anchored field (default body); the quote must exist in the current text.",
      inputSchema: {
        anchors: z.array(anchorSchema).min(1).describe("One or more entity/field/quote anchors."),
        kind: z.enum(["review", "question", "idea", "decision", "suggestion"]).describe("Note kind."),
        body: z.string().min(1).describe("Markdown body of the note."),
        author: z.string().min(1).describe("Agent ID creating the note, e.g. fable, beatrix, arty."),
        title: z.string().optional().describe("Optional short title used for the note filename slug."),
        proposed_text: z
          .string()
          .optional()
          .describe("Suggestions only: replacement for the quoted text (empty string deletes it)."),
        reason: z
          .enum(SUGGESTION_REASONS as [SuggestionReason, ...SuggestionReason[]])
          .optional()
          .describe("Suggestions only: typo, grammar, punctuation, clarity, pacing, voice, continuity, or other."),
        severity: z
          .enum(SUGGESTION_SEVERITIES as [SuggestionSeverity, ...SuggestionSeverity[]])
          .optional()
          .describe("Suggestions only: optional low, medium, or high."),
      },
    },
    async ({ anchors, kind, body, author, title, proposed_text, reason, severity }) => {
      if (isNoteTooBroad(body)) {
        return errJson(
          "One issue per note: split this into separate add_note calls, each anchored to its own quote. Keep any summary to a short verdict.",
          { code: "NOTE_TOO_BROAD" },
        );
      }
      const index = ctx.loadIndex();
      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();
      let noteAnchors: NoteAnchor[] = anchors;

      if (kind === "suggestion") {
        if (proposed_text === undefined || !reason) {
          return errJson("A suggestion needs proposed_text and reason.", { code: "INVALID_SUGGESTION" });
        }
        const anchorIndex = anchors.findIndex((anchor) => anchor.quote);
        if (anchorIndex < 0) {
          return errJson("A suggestion needs an anchor with the exact quote of the original text.", {
            code: "INVALID_SUGGESTION",
          });
        }
        const anchor = anchors[anchorIndex];
        const target = getSuggestionTarget(anchor, index);
        if ("error" in target) {
          return errJson(target.error, { code: "QUOTE_NOT_FOUND", entity_id: anchor.entity_id });
        }
        const match = matchSuggestionQuote(target.text, anchor);
        if (match.status === "stale") {
          return errJson(
            "Suggestion quote not found in " + anchor.entity_id + " " + target.fieldPath + ": " + match.reason +
              " Copy the quote exactly from the current text; if it repeats, pass start/end offsets or prefix/suffix context.",
            { code: "QUOTE_NOT_FOUND", entity_id: anchor.entity_id, field_path: target.fieldPath, quote: anchor.quote },
          );
        }
        if (proposed_text === anchor.quote) {
          return errJson("proposed_text is identical to the quote.", { code: "INVALID_SUGGESTION" });
        }
        noteAnchors = anchors.map((item, idx) =>
          idx === anchorIndex
            ? {
                ...item,
                field_path: item.field_path ?? "body",
                ...buildSuggestionContext(target.text, match.start, match.end),
              }
            : item,
        );
      }

      const noteTitle = deriveNoteTitle(title, body, anchors[0].entity_id);

      let result;
      try {
        result = createNote(
          {
            title: noteTitle,
            author: cleanAuthor,
            kind,
            anchors: noteAnchors,
            body,
            createdAt: nowIso,
            ...(kind === "suggestion" && proposed_text !== undefined && reason
              ? { suggestion: { proposed_text, reason, severity } }
              : {}),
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
        ...(kind === "suggestion" ? { proposed_text, reason, ...(severity ? { severity } : {}) } : {}),
      });
    },
  );
}
