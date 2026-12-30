import type { EntityDiffSummary } from "@storyboard-editor/changes";

export interface ReviewItem {
  key: string;
  entityId: string;
  /** Review cursor key of the item's file; unique even when entity ids repeat. */
  reviewKey: string;
  field: string;
  kind: "field" | "prose" | "none";
  fieldIndex?: number;
}

export interface ReviewGroup {
  diff: EntityDiffSummary;
  /** Unique per file; entity ids can repeat across files (e.g. a series and its audio bible). */
  groupKey: string;
  author: string;
  items: ReviewItem[];
}

/** One row per changed field (plus the prose body), grouped by entity. */
export function buildReviewGroups(diffs: EntityDiffSummary[]): ReviewGroup[] {
  return diffs.map((diff) => {
    const entityId = diff.entity.id;
    const reviewKey = diff.entity.reviewKey ?? entityId;
    const groupKey = diff.entity.path;
    const items: ReviewItem[] = diff.fieldDeltas.map((delta, fieldIndex) => ({
      key: `${groupKey}::field:${delta.fieldPath}`,
      entityId,
      reviewKey,
      field: delta.fieldPath,
      kind: "field",
      fieldIndex,
    }));
    if (diff.bodyChanged) {
      items.push({ key: `${groupKey}::body`, entityId, reviewKey, field: "body", kind: "prose" });
    }
    if (items.length === 0) {
      items.push({ key: `${groupKey}::none`, entityId, reviewKey, field: "revision", kind: "none" });
    }
    const updatedBy = diff.entity.data.updated_by;
    return { diff, groupKey, author: typeof updatedBy === "string" ? updatedBy : "", items };
  });
}

export function flattenReviewItems(groups: ReviewGroup[]): ReviewItem[] {
  return groups.flatMap((group) => group.items);
}

export type ReviewAction = "next" | "prev" | "mark";

/** Maps a keydown to a review action; ignores typing targets and modifier combos. */
export function reviewActionForKey(
  event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean },
  target: { tagName?: string; isContentEditable?: boolean } | null,
): ReviewAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const tag = target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return null;
  const key = event.key.toLowerCase();
  if (key === "j") return "next";
  if (key === "k") return "prev";
  if (key === "r") return "mark";
  return null;
}

export function stepReviewIndex(index: number, count: number, step: 1 | -1): number {
  if (count === 0) return 0;
  return Math.min(count - 1, Math.max(0, index + step));
}

/**
 * Picks the item to select after the current entity is marked reviewed: the first item
 * after it, otherwise the nearest item before it, otherwise null.
 */
export function nextItemAfterEntity(items: ReviewItem[], currentIndex: number, reviewKey: string): string | null {
  for (let index = currentIndex + 1; index < items.length; index++) {
    if (items[index].reviewKey !== reviewKey) return items[index].key;
  }
  for (let index = Math.min(currentIndex, items.length - 1); index >= 0; index--) {
    if (items[index].reviewKey !== reviewKey) return items[index].key;
  }
  return null;
}

/** Keeps the selection valid when the list changes; falls back to the given index. */
export function resolveSelectedIndex(items: ReviewItem[], selectedKey: string | null, fallbackIndex: number): number {
  const found = selectedKey ? items.findIndex((item) => item.key === selectedKey) : -1;
  if (found >= 0) return found;
  if (items.length === 0) return 0;
  return Math.min(Math.max(fallbackIndex, 0), items.length - 1);
}
