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
    return leftKeys.every((k) => Object.prototype.hasOwnProperty.call(rightObj, k) && deepEqual(leftObj[k], rightObj[k]));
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
