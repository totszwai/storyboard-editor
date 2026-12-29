import type { CastMemberHint, TtsSentence } from "./types.js";

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "rev", "gen", "col",
  "lt", "sgt", "capt", "cmdr", "adm", "hon", "pres", "gov", "sen", "rep",
  "vs", "etc", "eg", "ie", "no", "vol", "ch", "fig", "approx", "dept", "est",
]);

const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const HORIZONTAL_RULE_RE = /^\s*(?:[-*_]\s*){3,}$/;
const CLOSING_PUNCT_RE = /^[""''"\u201d\u2019)\]]/;
const QUOTE_SPAN_RE = /["\u201c][^"\u201d]{2,}["\u201d]/;

/** Returns the character index where markdown body begins after any YAML frontmatter. */
export function findFrontmatterEnd(rawText: string): number {
  const match = FRONTMATTER_RE.exec(rawText);
  return match ? match[0].length : 0;
}

/** Strips markdown formatting so TTS reads clean natural prose. */
export function cleanMarkdownForSpeech(raw: string): string {
  const withoutFrontmatter = raw.slice(findFrontmatterEnd(raw));
  return withoutFrontmatter
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*>+\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*{1,3}|_{1,3}|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

function isAbbreviationBeforeDot(text: string, dotIndex: number): boolean {
  let start = dotIndex - 1;
  while (start >= 0 && /[A-Za-z.]/.test(text[start]!)) {
    start--;
  }
  const token = text.slice(start + 1, dotIndex).replace(/\./g, "").toLowerCase();
  if (!token) return false;
  if (token.length === 1) return true; // Single initial like "J."
  return ABBREVIATIONS.has(token);
}

function isEllipsisEnd(text: string, index: number): boolean {
  const ch = text[index];
  if (ch === "\u2026") return true;
  return ch === "." && index >= 2 && text[index - 1] === "." && text[index - 2] === ".";
}

function isNextNonSpaceSentenceStart(text: string, afterIndex: number): boolean {
  let i = afterIndex;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  if (i >= text.length) return true;
  return /^[A-Z"\u201c'\u2018(\[]/.test(text[i]!);
}

function attributeSpeaker(
  sentenceText: string,
  castHints?: readonly CastMemberHint[],
): string | undefined {
  if (!castHints || castHints.length === 0) return undefined;
  if (!QUOTE_SPAN_RE.test(sentenceText)) return undefined;

  // Check text outside quotes first (dialogue tags like `"..." Harren said.`)
  const outsideQuotes = sentenceText.replace(/["\u201c][^"\u201d]*["\u201d]/g, " ");
  if (!outsideQuotes.trim()) return undefined;

  let matchedCharId: string | undefined;
  for (const hint of castHints) {
    for (const name of hint.names) {
      if (name.length < 2) continue;
      const escaped = name.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
      const re = new RegExp(`\\b${escaped}\\b`, "i");
      if (re.test(outsideQuotes)) {
        // Ambiguous if two different cast members appear in the same tag; fall back to narrator.
        if (matchedCharId && matchedCharId !== hint.charId) return undefined;
        matchedCharId = hint.charId;
      }
    }
  }
  return matchedCharId;
}

function splitParagraphSentences(
  paragraph: string,
  paragraphOffset: number,
  out: TtsSentence[],
  castHints?: readonly CastMemberHint[],
): void {
  if (HORIZONTAL_RULE_RE.test(paragraph)) return;

  let segStart = 0;
  let i = 0;

  while (i < paragraph.length) {
    const ch = paragraph[i]!;
    let isBoundary = false;

    if (ch === "!" || ch === "?") {
      while (i + 1 < paragraph.length && (paragraph[i + 1] === "!" || paragraph[i + 1] === "?")) {
        i++;
      }
      isBoundary = true;
    } else if (ch === "\u2026") {
      isBoundary = isNextNonSpaceSentenceStart(paragraph, i + 1);
    } else if (ch === ".") {
      if (paragraph[i + 1] === ".") {
        // Part of an ellipsis; advance to the final dot.
        while (i + 1 < paragraph.length && paragraph[i + 1] === ".") i++;
        isBoundary = isNextNonSpaceSentenceStart(paragraph, i + 1);
      } else if (!isAbbreviationBeforeDot(paragraph, i)) {
        // Avoid splitting decimal numbers like 3.14
        const prevDigit = i > 0 && /\d/.test(paragraph[i - 1]!);
        const nextDigit = i + 1 < paragraph.length && /\d/.test(paragraph[i + 1]!);
        if (!(prevDigit && nextDigit)) {
          isBoundary = true;
        }
      }
    }

    if (isBoundary) {
      let end = i + 1;
      while (end < paragraph.length && CLOSING_PUNCT_RE.test(paragraph[end]!)) {
        end++;
      }
      // Require whitespace or end-of-paragraph after closing punctuation
      if (end < paragraph.length && !/\s/.test(paragraph[end]!)) {
        i = end;
        continue;
      }
      pushSentenceSlice(paragraph, segStart, end, paragraphOffset, out, castHints);
      segStart = end;
      while (segStart < paragraph.length && /\s/.test(paragraph[segStart]!)) {
        segStart++;
      }
      i = segStart;
      continue;
    }

    i++;
  }

  if (segStart < paragraph.length) {
    pushSentenceSlice(paragraph, segStart, paragraph.length, paragraphOffset, out, castHints);
  }
}

function pushSentenceSlice(
  paragraph: string,
  localStart: number,
  localEnd: number,
  paragraphOffset: number,
  out: TtsSentence[],
  castHints?: readonly CastMemberHint[],
): void {
  let start = localStart;
  let end = localEnd;
  while (start < end && /\s/.test(paragraph[start]!)) start++;
  while (end > start && /\s/.test(paragraph[end - 1]!)) end--;
  if (end <= start) return;

  const text = paragraph.slice(start, end);
  const spokenText = cleanMarkdownForSpeech(text);
  if (!spokenText || !/[A-Za-z0-9]/.test(spokenText)) return;

  const speakerCharId = attributeSpeaker(text, castHints);
  out.push({
    index: out.length,
    text,
    spokenText,
    start: paragraphOffset + start,
    end: paragraphOffset + end,
    ...(speakerCharId ? { speakerCharId } : {}),
  });
}

/**
 * Splits markdown prose into speakable sentences while preserving exact
 * character offsets in `rawText` for highlighting and caret lookup.
 */
export function splitIntoSentences(
  rawText: string,
  castHints?: readonly CastMemberHint[],
): TtsSentence[] {
  const bodyStart = findFrontmatterEnd(rawText);
  const sentences: TtsSentence[] = [];
  const paragraphBreakRe = /\r?\n[ \t]*\r?\n+/g;
  paragraphBreakRe.lastIndex = bodyStart;

  let cursor = bodyStart;
  let match: RegExpExecArray | null;
  while ((match = paragraphBreakRe.exec(rawText)) !== null) {
    const para = rawText.slice(cursor, match.index);
    if (para.trim()) {
      splitParagraphSentences(para, cursor, sentences, castHints);
    }
    cursor = match.index + match[0].length;
  }

  if (cursor < rawText.length) {
    const tail = rawText.slice(cursor);
    if (tail.trim()) {
      splitParagraphSentences(tail, cursor, sentences, castHints);
    }
  }

  return sentences;
}

/** Maps a textarea caret offset in `rawText` to the starting sentence index. */
export function findSentenceIndexAtCaret(
  sentences: readonly TtsSentence[],
  caretOffset: number,
): number {
  if (sentences.length === 0 || caretOffset <= 0) return 0;

  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i]!;
    if (caretOffset >= sentence.start && caretOffset <= sentence.end) {
      return i;
    }
    if (caretOffset < sentence.start) {
      return i;
    }
  }

  // Caret is past the last sentence: restart from the top.
  return 0;
}

/** Extracts speakable sentences from an explicit text selection, keeping full-text offsets. */
export function extractSelectionSentences(
  rawText: string,
  selectionStart: number,
  selectionEnd: number,
  castHints?: readonly CastMemberHint[],
): TtsSentence[] {
  const start = Math.max(0, Math.min(selectionStart, selectionEnd));
  const end = Math.min(rawText.length, Math.max(selectionStart, selectionEnd));
  if (end <= start) return [];

  const slice = rawText.slice(start, end);
  return splitIntoSentences(slice, castHints).map((s, idx) => ({
    ...s,
    index: idx,
    start: s.start + start,
    end: s.end + start,
  }));
}

/** Builds simple name hints for dialogue attribution from character IDs and optional titles. */
export function buildCastHints(
  castCharIds: readonly string[],
  titlesById?: ReadonlyMap<string, string>,
): CastMemberHint[] {
  return castCharIds.map((charId) => {
    const names = new Set<string>();
    const title = titlesById?.get(charId);
    if (title) {
      names.add(title.trim());
      const firstWord = title.trim().split(/\s+/)[0];
      if (firstWord && firstWord.length >= 2) names.add(firstWord);
    }
    const slug = charId.replace(/^char:/, "");
    const parts = slug.split("-").filter((p) => p.length >= 2);
    if (parts.length > 0) {
      names.add(parts.join(" "));
      names.add(parts[0]!);
    }
    return { charId, names: [...names] };
  });
}

// Re-export ellipsis helper only for internal cleanliness
export { isEllipsisEnd };
