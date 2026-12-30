import type {
  ChangeItem,
  ChangeSetLogEntry,
  ReviewEntitySnapshot,
  ReviewsMap,
  UnreviewedEntity,
} from "./types.js";

/** Review state Eric used before the editor reviewed as himself. */
export const SEED_REVIEWER_ID = "fable";

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "");
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function hasReviewState(reviews: ReviewsMap, reviewerId: string): boolean {
  const cursors = reviews[reviewerId];
  return Boolean(cursors && Object.keys(cursors).length > 0);
}

/**
 * Until the user has marked anything reviewed, reuse the cursors of the reviewer they used before,
 * so switching the Review tab to the user does not resurface everything already reviewed.
 */
export function withSeededReviewer(
  reviews: ReviewsMap,
  reviewerId: string,
  seedId: string = SEED_REVIEWER_ID,
): ReviewsMap {
  if (hasReviewState(reviews, reviewerId) || !hasReviewState(reviews, seedId)) return reviews;
  return { ...reviews, [reviewerId]: { ...reviews[seedId] } };
}

function itemMatchesEntity(item: ChangeItem, entity: ReviewEntitySnapshot): boolean {
  if (item.file_path) return normalizePath(item.file_path) === normalizePath(entity.path);
  return item.entity_id === entity.id;
}

function itemRevision(item: ChangeItem): number | undefined {
  return item.op === "move" ? undefined : item.new_revision;
}

/**
 * True when someone other than the user changed the entity after the user's cursor: either the
 * last writer (updated_by) is someone else, or a pending or logged change by someone else is newer
 * than the cursor. The latter keeps files reviewable when the user edited them after another author.
 */
export function wasChangedByOthers(
  unreviewed: UnreviewedEntity,
  userId: string,
  recordedChanges: ChangeItem[],
  cursorReviewedAt?: string,
): boolean {
  const { entity, cursorRevision } = unreviewed;
  const updatedBy = entity.data.updated_by;
  if (typeof updatedBy !== "string" || !sameName(updatedBy, userId)) return true;

  return recordedChanges.some((item) => {
    if (sameName(item.author, userId) || !itemMatchesEntity(item, entity)) return false;
    const revision = itemRevision(item);
    if (revision !== undefined) return revision > cursorRevision;
    return !cursorReviewedAt || item.timestamp > cursorReviewedAt;
  });
}

export function findUnreviewedByOthers(
  unreviewed: UnreviewedEntity[],
  reviews: ReviewsMap,
  userId: string,
  pendingItems: ChangeItem[],
  changeSetLog: ChangeSetLogEntry[],
): UnreviewedEntity[] {
  const recordedChanges = [
    ...pendingItems,
    ...changeSetLog.flatMap((entry) => entry.payload.changes),
  ];
  return unreviewed.filter((item) => {
    const cursor = reviews[userId]?.[item.entity.reviewKey ?? item.entity.id];
    return wasChangedByOthers(item, userId, recordedChanges, cursor?.last_reviewed_at);
  });
}
