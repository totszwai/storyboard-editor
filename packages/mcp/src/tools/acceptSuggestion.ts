import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createSchemaValidator } from "@storyboard-editor/schema";
import { applyEntityEdit } from "@storyboard-editor/repo";
import {
  evaluateSuggestion,
  getSuggestionProposedText,
  replaceRange,
  setNoteStatus,
} from "@storyboard-editor/notes";
import type { StoryRepoContext } from "../context.js";
import { setFieldByPath } from "../fieldPath.js";
import { errJson, normalizeAuthor, okJson } from "./helpers.js";

export function registerAcceptSuggestionTool(server: McpServer, ctx: StoryRepoContext): void {
  const validator = createSchemaValidator();

  server.registerTool(
    "accept_suggestion",
    {
      description:
        "Author-side: apply an open suggestion note's proposed_text in place of its quoted span, then resolve the note as accepted. Refuses stale suggestions whose quote no longer matches.",
      inputSchema: {
        note_id: z.string().min(1).describe("Suggestion note ID, e.g. note:20261229-fix-typo."),
        author: z.string().min(1).describe("Author accepting the suggestion, e.g. fable or eric."),
      },
    },
    async ({ note_id, author }) => {
      const index = ctx.loadIndex();
      const note = index.notes.find((n) => n.id === note_id);
      if (!note) return errJson('Note "' + note_id + '" not found.', { code: "NOT_FOUND", note_id });
      if (note.kind !== "suggestion") {
        return errJson('Note "' + note_id + '" is not a suggestion.', { code: "NOT_SUGGESTION", note_id });
      }
      if (note.status !== "open") {
        return errJson('Suggestion "' + note_id + '" is already ' + note.status + ".", { code: "NOT_OPEN", note_id });
      }

      const state = evaluateSuggestion(note, index);
      if (!state.target || state.match.status === "stale") {
        const reason = state.match.status === "stale" ? state.match.reason : "Suggestion target not found.";
        return errJson('Suggestion "' + note_id + '" is stale and was not applied: ' + reason, {
          code: "SUGGESTION_STALE",
          note_id,
        });
      }

      const cleanAuthor = normalizeAuthor(author);
      const nowIso = new Date().toISOString();
      const { target } = state;
      const { start, end } = state.match;
      const proposed = getSuggestionProposedText(note);
      const nextText = replaceRange(target.text, start, end, proposed);
      const entity = target.entity;

      let editResult;
      if (target.fieldPath !== "body") {
        const nextData = setFieldByPath(entity.data, target.fieldPath, nextText).nextData;
        editResult = applyEntityEdit(entity, nextData, { author: cleanAuthor, nowIso });
      } else if (target.isExternalProse) {
        editResult = applyEntityEdit(entity, entity.data, { author: cleanAuthor, nowIso });
      } else {
        const normalized = nextText.startsWith("\n") || nextText.length === 0 ? nextText : "\n" + nextText;
        editResult = applyEntityEdit(entity, entity.data, { author: cleanAuthor, nowIso, nextBody: normalized });
      }

      const schemaIssues = validator.validate(entity.kind, editResult.nextData);
      if (schemaIssues.length > 0) {
        return errJson("Accepting the suggestion would make the entity invalid.", {
          code: "SCHEMA_INVALID",
          issues: schemaIssues,
        });
      }

      if (target.isExternalProse) ctx.writeFileAtomic(target.filePath, nextText);
      ctx.writeFileAtomic(editResult.file.path, editResult.file.content);
      ctx.appendPendingEdit({
        entityId: entity.id,
        filePath: target.filePath,
        beforeData: entity.data,
        afterData: editResult.nextData,
        ...(target.fieldPath === "body" ? { beforeBody: target.text, afterBody: nextText } : {}),
        baseRevision: editResult.baseRevision,
        newRevision: editResult.newRevision,
        author: cleanAuthor,
        timestamp: nowIso,
        note: "suggested by " + note.author,
      });

      const resolved = setNoteStatus(note, "resolved", { resolution: "accepted", resolvedBy: cleanAuthor });
      ctx.writeFileAtomic(resolved.file.path, resolved.file.content);
      ctx.appendPendingNote({
        noteId: note.id,
        filePath: note.path,
        action: "resolve",
        author: cleanAuthor,
        before: { status: note.status },
        after: { status: "resolved", resolution: "accepted" },
        timestamp: nowIso,
      });

      return okJson({
        id: note.id,
        status: "resolved",
        resolution: "accepted",
        resolved_by: cleanAuthor,
        entity_id: entity.id,
        field_path: target.fieldPath,
        file_path: target.filePath,
        replaced: target.text.slice(start, end),
        proposed_text: proposed,
        suggested_by: note.author,
        new_revision: editResult.newRevision,
      });
    },
  );
}
