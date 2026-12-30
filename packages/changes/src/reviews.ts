import { createSchemaValidator, type SchemaValidationIssue } from "@storyboard-editor/schema";
import type {
  ReviewCursor,
  ReviewEntitySnapshot,
  ReviewsMap,
  UnreviewedEntity,
} from "./types.js";

export const REVIEWS_FILE_PATH = ".story-editor/reviews.json";

export function parseReviewsMap(raw: unknown): ReviewsMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: ReviewsMap = {};

  for (const [agentId, entityMap] of Object.entries(raw as Record<string, unknown>)) {
    if (!agentId || !entityMap || typeof entityMap !== "object" || Array.isArray(entityMap)) {
      continue;
    }
    const cursors: Record<string, ReviewCursor> = {};
    for (const [entityId, cursor] of Object.entries(entityMap as Record<string, unknown>)) {
      if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) continue;
      const obj = cursor as Record<string, unknown>;
      if (
        typeof obj.last_reviewed_revision === "number" &&
        Number.isInteger(obj.last_reviewed_revision) &&
        obj.last_reviewed_revision >= 0 &&
        typeof obj.last_reviewed_at === "string"
      ) {
        cursors[entityId] = {
          last_reviewed_revision: obj.last_reviewed_revision,
          last_reviewed_at: obj.last_reviewed_at,
        };
      }
    }
    result[agentId] = cursors;
  }

  return result;
}

/**
 * Series-scoped files (art manifest, audio bible, ...) reuse the series id, but each file has its
 * own revision counter, so they need their own review cursor. The series file keeps the plain id,
 * so existing reviews.json entries keep working. Other files get a schema-valid key such as
 * "diff:art-manifest-vesper".
 */
export function assignReviewKeys(entities: ReviewEntitySnapshot[]): void {
  const idCounts = new Map<string, number>();
  for (const entity of entities) idCounts.set(entity.id, (idCounts.get(entity.id) ?? 0) + 1);
  for (const entity of entities) {
    const sharesId = (idCounts.get(entity.id) ?? 0) > 1;
    entity.reviewKey =
      sharesId && entity.kind !== "series"
        ? `diff:${entity.kind}-${entity.id.slice(entity.id.indexOf(":") + 1)}`
        : entity.id;
  }
}

function cursorKey(entity: Pick<ReviewEntitySnapshot, "id" | "reviewKey">): string {
  return entity.reviewKey ?? entity.id;
}

export function getParticipantCursor(
  reviews: ReviewsMap,
  participantId: string,
  entity: Pick<ReviewEntitySnapshot, "id" | "reviewKey" | "legacyLastReviewedRevision">,
): { revision: number; source: "reviews.json" | "legacy" | "none" } {
  const cursor = reviews[participantId]?.[cursorKey(entity)];
  if (cursor && typeof cursor.last_reviewed_revision === "number") {
    return { revision: cursor.last_reviewed_revision, source: "reviews.json" };
  }
  // Deprecated entity last_reviewed_revision is read-only fallback when reviews.json has no entry
  if (
    typeof entity.legacyLastReviewedRevision === "number" &&
    Number.isInteger(entity.legacyLastReviewedRevision) &&
    entity.legacyLastReviewedRevision >= 0
  ) {
    return { revision: entity.legacyLastReviewedRevision, source: "legacy" };
  }
  return { revision: 0, source: "none" };
}

export function findUnreviewedEntities(
  entities: ReviewEntitySnapshot[],
  reviews: ReviewsMap,
  participantId: string,
): UnreviewedEntity[] {
  const unreviewed: UnreviewedEntity[] = [];
  for (const entity of entities) {
    if (!entity.id) continue;
    const cursor = getParticipantCursor(reviews, participantId, entity);
    if (entity.revision > cursor.revision) {
      unreviewed.push({
        entity,
        cursorRevision: cursor.revision,
        cursorSource: cursor.source,
      });
    }
  }
  return unreviewed;
}

export function markEntitiesReviewed(
  reviews: ReviewsMap,
  participantId: string,
  entities: { id: string; reviewKey?: string; revision: number }[],
  reviewedAt?: string,
): ReviewsMap {
  const timestamp = reviewedAt ?? new Date().toISOString();
  const next: ReviewsMap = structuredClone(reviews);
  const agentCursors = next[participantId] ?? {};

  for (const entity of entities) {
    if (!entity.id) continue;
    const rev = Math.max(0, Math.floor(entity.revision));
    agentCursors[cursorKey(entity)] = {
      last_reviewed_revision: rev,
      last_reviewed_at: timestamp,
    };
  }

  next[participantId] = agentCursors;
  return next;
}

export function validateReviewsMap(reviews: ReviewsMap): SchemaValidationIssue[] {
  const validator = createSchemaValidator();
  return validator.validate("reviews", reviews);
}

export function serializeReviewsMap(reviews: ReviewsMap): string {
  return `${JSON.stringify(reviews, null, 2)}\n`;
}
