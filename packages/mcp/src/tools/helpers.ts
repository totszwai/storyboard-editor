import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { StoryEntity } from "@storyboard-editor/repo";

export function okJson(payload: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

export function errJson(message: string, details?: Record<string, unknown>): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ error: message, ...(details ?? {}) }),
      },
    ],
  };
}

export function getEntityRevision(entity: StoryEntity): number {
  return typeof entity.data.revision === "number" && Number.isInteger(entity.data.revision)
    ? entity.data.revision
    : 0;
}

export function checkExpectedRevision(
  entity: StoryEntity,
  expectedRevision: number | undefined,
): CallToolResult | null {
  if (expectedRevision === undefined) return null;
  const currentRevision = getEntityRevision(entity);
  if (currentRevision !== expectedRevision) {
    return errJson(
      `Revision conflict for "${entity.id}": expected ${expectedRevision}, current is ${currentRevision}.`,
      {
        code: "REVISION_CONFLICT",
        entity_id: entity.id,
        expected_revision: expectedRevision,
        current_revision: currentRevision,
      },
    );
  }
  return null;
}

export function normalizeAuthor(author: string): string {
  const trimmed = author.trim();
  if (!trimmed) {
    throw new Error("author must be a non-empty string.");
  }
  return trimmed;
}
