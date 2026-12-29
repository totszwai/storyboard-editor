import { stringify as stringifyYaml } from "yaml";
import { createSchemaValidator, type SchemaValidationIssue } from "@storyboard-editor/schema";
import {
  parseMarkdownFrontmatter,
  updateMarkdownFrontmatter,
  type NoteAnchor,
  type NoteEntity,
  type NoteReply,
  type VirtualFile,
} from "@storyboard-editor/repo";

export interface ParseNoteResult {
  note: NoteEntity | null;
  issues: SchemaValidationIssue[];
  parseError?: string;
}

function readAnchors(data: Record<string, unknown>): NoteAnchor[] {
  if (!Array.isArray(data.anchors)) return [];
  const anchors: NoteAnchor[] = [];
  for (const entry of data.anchors) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.entity_id !== "string") continue;
    anchors.push({
      entity_id: obj.entity_id,
      ...(typeof obj.field_path === "string" ? { field_path: obj.field_path } : {}),
      ...(typeof obj.quote === "string" ? { quote: obj.quote } : {}),
      ...(typeof obj.start === "number" ? { start: obj.start } : {}),
      ...(typeof obj.end === "number" ? { end: obj.end } : {}),
      ...(typeof obj.prefix === "string" ? { prefix: obj.prefix } : {}),
      ...(typeof obj.suffix === "string" ? { suffix: obj.suffix } : {}),
    });
  }
  return anchors;
}

function readReplies(data: Record<string, unknown>): NoteReply[] {
  if (!Array.isArray(data.replies)) return [];
  const replies: NoteReply[] = [];
  for (const entry of data.replies) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    if (
      typeof obj.author === "string" &&
      typeof obj.created_at === "string" &&
      typeof obj.body === "string"
    ) {
      replies.push({
        author: obj.author,
        created_at: obj.created_at,
        body: obj.body,
      });
    }
  }
  return replies;
}

export function validateNoteFrontmatter(data: Record<string, unknown>): SchemaValidationIssue[] {
  const validator = createSchemaValidator();
  return validator.validate("note", data);
}

export function parseNoteFile(file: VirtualFile): ParseNoteResult {
  const parsed = parseMarkdownFrontmatter(file.content);
  if (!parsed.hasFrontmatter || parsed.error || !parsed.data) {
    return {
      note: null,
      issues: [],
      parseError: parsed.error ?? "Missing YAML frontmatter",
    };
  }

  const data = parsed.data;
  const issues = validateNoteFrontmatter(data);
  const note: NoteEntity = {
    id: typeof data.id === "string" ? data.id : `note:${file.path}`,
    path: file.path,
    author: typeof data.author === "string" ? data.author : "unknown",
    created_at: typeof data.created_at === "string" ? data.created_at : "",
    kind: typeof data.kind === "string" ? data.kind : "review",
    status: typeof data.status === "string" ? data.status : "open",
    anchors: readAnchors(data),
    replies: readReplies(data),
    ...(typeof data.resolved_by_change_set === "string"
      ? { resolved_by_change_set: data.resolved_by_change_set }
      : {}),
    body: parsed.body,
    data,
    rawContent: file.content,
  };

  return { note, issues };
}

function cleanFrontmatterData(data: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * Serializes a note to a markdown VirtualFile. When updating an existing note and
 * nextBody is omitted, the markdown body bytes are preserved verbatim.
 */
export function serializeNoteFile(
  note: NoteEntity,
  nextData?: Record<string, unknown>,
  nextBody?: string,
): VirtualFile {
  const dataToWrite = cleanFrontmatterData(nextData ?? note.data);

  if (note.rawContent) {
    return {
      path: note.path,
      content: updateMarkdownFrontmatter(note.rawContent, dataToWrite, nextBody),
    };
  }

  const yamlText = stringifyYaml(dataToWrite, { lineWidth: 0 });
  const normalizedYaml = yamlText.endsWith("\n") ? yamlText : `${yamlText}\n`;
  const finalBody = nextBody !== undefined ? nextBody : note.body;
  return {
    path: note.path,
    content: `---\n${normalizedYaml}---\n${finalBody}`,
  };
}
