const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function splitFieldPath(fieldPath: string): string[] {
  const trimmed = fieldPath.trim();
  if (!trimmed) {
    throw new Error("field_path cannot be empty.");
  }
  const parts = trimmed.split(".").map((segment) => segment.trim());
  for (const part of parts) {
    if (!part) {
      throw new Error(`Invalid field_path "${fieldPath}": empty segment.`);
    }
    if (FORBIDDEN_KEYS.has(part)) {
      throw new Error(`Forbidden field_path segment "${part}".`);
    }
  }
  return parts;
}

function isArrayIndex(segment: string): boolean {
  return /^(?:0|[1-9][0-9]*)$/.test(segment);
}

export function getFieldByPath(data: Record<string, unknown>, fieldPath: string): unknown {
  const segments = splitFieldPath(fieldPath);
  let cursor: unknown = data;
  for (const segment of segments) {
    if (cursor === null || cursor === undefined) return undefined;
    if (Array.isArray(cursor)) {
      if (!isArrayIndex(segment)) return undefined;
      cursor = cursor[Number(segment)];
      continue;
    }
    if (typeof cursor === "object") {
      cursor = (cursor as Record<string, unknown>)[segment];
      continue;
    }
    return undefined;
  }
  return cursor;
}

export function setFieldByPath(
  data: Record<string, unknown>,
  fieldPath: string,
  value: unknown,
): { nextData: Record<string, unknown>; before: unknown } {
  const segments = splitFieldPath(fieldPath);
  const nextData = structuredClone(data);
  const before = getFieldByPath(data, fieldPath);

  let cursor: unknown = nextData;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    const nextSegment = segments[i + 1];
    const nextIsIndex = isArrayIndex(nextSegment);

    if (Array.isArray(cursor)) {
      if (!isArrayIndex(segment)) {
        throw new Error(`Cannot access property "${segment}" on an array in "${fieldPath}".`);
      }
      const idx = Number(segment);
      if (idx < 0 || idx > cursor.length) {
        throw new Error(`Array index ${idx} out of bounds in "${fieldPath}".`);
      }
      if (cursor[idx] === null || typeof cursor[idx] !== "object") {
        cursor[idx] = nextIsIndex ? [] : {};
      }
      cursor = cursor[idx];
      continue;
    }

    if (typeof cursor === "object" && cursor !== null) {
      const record = cursor as Record<string, unknown>;
      const existing = record[segment];
      if (existing === null || typeof existing !== "object") {
        record[segment] = nextIsIndex ? [] : {};
      }
      cursor = record[segment];
      continue;
    }

    throw new Error(`Cannot traverse non-object at "${segment}" in "${fieldPath}".`);
  }

  const leaf = segments[segments.length - 1];
  if (Array.isArray(cursor)) {
    if (!isArrayIndex(leaf)) {
      throw new Error(`Cannot set property "${leaf}" on an array in "${fieldPath}".`);
    }
    const idx = Number(leaf);
    if (idx < 0 || idx > cursor.length) {
      throw new Error(`Array index ${idx} out of bounds in "${fieldPath}".`);
    }
    if (value === undefined) {
      cursor.splice(idx, 1);
    } else {
      cursor[idx] = value;
    }
  } else if (typeof cursor === "object" && cursor !== null) {
    const record = cursor as Record<string, unknown>;
    if (value === undefined) {
      delete record[leaf];
    } else {
      record[leaf] = value;
    }
  } else {
    throw new Error(`Cannot set "${leaf}" on a non-object in "${fieldPath}".`);
  }

  return { nextData, before };
}

export function extractFields(
  data: Record<string, unknown>,
  fields: string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const fieldPath of fields) {
    result[fieldPath] = getFieldByPath(data, fieldPath);
  }
  return result;
}
