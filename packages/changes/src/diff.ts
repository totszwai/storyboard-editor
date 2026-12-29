import type { EntityBaseline, EntityDiffSummary, ReviewEntitySnapshot, TextDiffLine } from "./types.js";

const IGNORED_META_KEYS = new Set([
  "revision",
  "updated_at",
  "updated_by",
  "last_reviewed_revision",
  "last_reviewed_by",
  "last_reviewed_at",
]);

export interface FieldDelta {
  fieldPath: string;
  before: unknown;
  after: unknown;
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, idx) => deepEqual(item, right[idx]));
  }
  if (typeof left === "object" && typeof right === "object") {
    const leftObj = left as Record<string, unknown>;
    const rightObj = right as Record<string, unknown>;
    const leftKeys = Object.keys(leftObj).filter((k) => leftObj[k] !== undefined);
    const rightKeys = Object.keys(rightObj).filter((k) => rightObj[k] !== undefined);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every(
      (k) => Object.prototype.hasOwnProperty.call(rightObj, k) && deepEqual(leftObj[k], rightObj[k]),
    );
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Produces leaf-level field deltas between two entity frontmatter objects.
 * Arrays are diffed as whole values at their field path so order edits stay compact.
 */
export function diffEntityFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  prefix = "",
): FieldDelta[] {
  const deltas: FieldDelta[] = [];
  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);

  for (const key of allKeys) {
    if (!prefix && IGNORED_META_KEYS.has(key)) continue;
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    const prev = before[key];
    const next = after[key];
    if (deepEqual(prev, next)) continue;

    if (isPlainObject(prev) && isPlainObject(next)) {
      deltas.push(...diffEntityFields(prev, next, fieldPath));
    } else {
      deltas.push({
        fieldPath,
        before: prev === undefined ? null : structuredClone(prev),
        after: next === undefined ? null : structuredClone(next),
      });
    }
  }

  return deltas;
}

/**
 * Computes a readable line-by-line diff for prose bodies.
 */
export function diffTextLines(before: string, after: string): TextDiffLine[] {
  if (before === after) return [];
  const beforeLines = before ? before.replace(/\r\n/g, "\n").split("\n") : [];
  const afterLines = after ? after.replace(/\r\n/g, "\n").split("\n") : [];

  // Fallback for very large passages to keep O(n*m) memory bounded
  if (beforeLines.length * afterLines.length > 200_000) {
    return [
      ...beforeLines.map((text): TextDiffLine => ({ kind: "remove", text })),
      ...afterLines.map((text): TextDiffLine => ({ kind: "add", text })),
    ];
  }

  const rows = beforeLines.length;
  const cols = afterLines.length;
  const lcs: number[][] = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));

  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      if (beforeLines[r] === afterLines[c]) {
        lcs[r][c] = lcs[r + 1][c + 1] + 1;
      } else {
        lcs[r][c] = Math.max(lcs[r + 1][c], lcs[r][c + 1]);
      }
    }
  }

  const lines: TextDiffLine[] = [];
  let r = 0;
  let c = 0;
  while (r < rows && c < cols) {
    if (beforeLines[r] === afterLines[c]) {
      lines.push({ kind: "context", text: beforeLines[r] });
      r++;
      c++;
    } else if (lcs[r + 1][c] >= lcs[r][c + 1]) {
      lines.push({ kind: "remove", text: beforeLines[r] });
      r++;
    } else {
      lines.push({ kind: "add", text: afterLines[c] });
      c++;
    }
  }
  while (r < rows) {
    lines.push({ kind: "remove", text: beforeLines[r++] });
  }
  while (c < cols) {
    lines.push({ kind: "add", text: afterLines[c++] });
  }
  return lines;
}

export function computeEntityDiff(
  entity: ReviewEntitySnapshot,
  cursorRevision: number,
  baseline?: EntityBaseline,
): EntityDiffSummary {
  const beforeData = baseline ? baseline.data : {};
  const beforeBody = baseline ? baseline.body : "";
  const baselineSource = baseline ? baseline.source : "none";

  const fieldDeltas = diffEntityFields(beforeData, entity.data);
  const bodyChanged = beforeBody !== entity.body;
  const bodyDiffLines = bodyChanged ? diffTextLines(beforeBody, entity.body) : [];

  return {
    entity,
    cursorRevision,
    baselineSource,
    fieldDeltas,
    bodyChanged,
    ...(bodyChanged ? { bodyBefore: beforeBody, bodyAfter: entity.body } : {}),
    bodyDiffLines,
  };
}
