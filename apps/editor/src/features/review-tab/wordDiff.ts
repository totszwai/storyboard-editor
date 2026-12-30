import type { TextDiffLine } from "@storyboard-editor/changes";

export interface WordSegment {
  kind: "same" | "add" | "remove";
  text: string;
}

export interface SideBySideRow {
  left: WordSegment[] | null;
  right: WordSegment[] | null;
  leftKind: "context" | "remove" | "empty";
  rightKind: "context" | "add" | "empty";
}

/** Splits text into words and the whitespace between them, keeping both as tokens. */
function tokenize(text: string): string[] {
  return text.match(/\s+|\S+/g) ?? [];
}

function pushSegment(segments: WordSegment[], kind: WordSegment["kind"], text: string) {
  const last = segments[segments.length - 1];
  if (last && last.kind === kind) last.text += text;
  else segments.push({ kind, text });
}

/** Word-level diff of two strings via longest common subsequence. */
export function diffWords(before: string, after: string): WordSegment[] {
  const beforeWords = tokenize(before);
  const afterWords = tokenize(after);
  const segments: WordSegment[] = [];

  // Bound the O(n*m) table for very long passages.
  if (beforeWords.length * afterWords.length > 250_000) {
    if (before) segments.push({ kind: "remove", text: before });
    if (after) segments.push({ kind: "add", text: after });
    return segments;
  }

  const rows = beforeWords.length;
  const cols = afterWords.length;
  const lcs: number[][] = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  for (let row = rows - 1; row >= 0; row--) {
    for (let col = cols - 1; col >= 0; col--) {
      lcs[row][col] =
        beforeWords[row] === afterWords[col]
          ? lcs[row + 1][col + 1] + 1
          : Math.max(lcs[row + 1][col], lcs[row][col + 1]);
    }
  }

  let row = 0;
  let col = 0;
  while (row < rows && col < cols) {
    if (beforeWords[row] === afterWords[col]) {
      pushSegment(segments, "same", beforeWords[row]);
      row++;
      col++;
    } else if (lcs[row + 1][col] >= lcs[row][col + 1]) {
      pushSegment(segments, "remove", beforeWords[row++]);
    } else {
      pushSegment(segments, "add", afterWords[col++]);
    }
  }
  while (row < rows) pushSegment(segments, "remove", beforeWords[row++]);
  while (col < cols) pushSegment(segments, "add", afterWords[col++]);
  return segments;
}

function sideOf(segments: WordSegment[], hidden: WordSegment["kind"]): WordSegment[] {
  return segments.filter((segment) => segment.kind !== hidden);
}

/**
 * Aligns a line diff into side-by-side rows. Runs of removed lines are paired with the
 * following added lines, and each pair gets word-level highlights.
 */
export function buildSideBySideRows(lines: TextDiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.kind === "context") {
      const same: WordSegment[] = [{ kind: "same", text: line.text }];
      rows.push({ left: same, right: same, leftKind: "context", rightKind: "context" });
      index++;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (index < lines.length && lines[index].kind !== "context") {
      (lines[index].kind === "remove" ? removed : added).push(lines[index].text);
      index++;
    }
    const pairCount = Math.max(removed.length, added.length);
    for (let pair = 0; pair < pairCount; pair++) {
      const before = removed[pair];
      const after = added[pair];
      if (before !== undefined && after !== undefined) {
        const words = diffWords(before, after);
        rows.push({
          left: sideOf(words, "add"),
          right: sideOf(words, "remove"),
          leftKind: "remove",
          rightKind: "add",
        });
      } else if (before !== undefined) {
        rows.push({ left: [{ kind: "remove", text: before }], right: null, leftKind: "remove", rightKind: "empty" });
      } else {
        rows.push({ left: null, right: [{ kind: "add", text: after }], leftKind: "empty", rightKind: "add" });
      }
    }
  }
  return rows;
}

export interface UnifiedLine {
  kind: TextDiffLine["kind"];
  segments: WordSegment[];
}

/** Line diff where paired changed lines carry word-level highlights. */
export function buildUnifiedLines(lines: TextDiffLine[]): UnifiedLine[] {
  const result: UnifiedLine[] = [];
  for (const row of buildSideBySideRows(lines)) {
    if (row.leftKind === "context") {
      result.push({ kind: "context", segments: row.left ?? [] });
      continue;
    }
    if (row.left) result.push({ kind: "remove", segments: row.left });
    if (row.right) result.push({ kind: "add", segments: row.right });
  }
  // Keep removals grouped before additions per hunk, matching the original line diff order.
  return result;
}
