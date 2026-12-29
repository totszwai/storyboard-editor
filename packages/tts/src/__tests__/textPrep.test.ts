import { describe, expect, it } from "vitest";
import {
  buildCastHints,
  cleanMarkdownForSpeech,
  DEFAULT_NARRATOR_VOICE,
  extractSelectionSentences,
  findSentenceIndexAtCaret,
  KOKORO_VOICES,
  splitIntoSentences,
} from "../index.js";

describe("@storyboard-editor/tts textPrep", () => {
  it("uses am_michael as the default male narrator voice", () => {
    expect(DEFAULT_NARRATOR_VOICE).toBe("am_michael");
    const voice = KOKORO_VOICES.find((v) => v.id === DEFAULT_NARRATOR_VOICE);
    expect(voice?.gender).toBe("male");
  });

  it("strips YAML frontmatter and markdown formatting for speech", () => {
    const raw = [
      "---",
      "id: scene:test",
      "title: Test Scene",
      "---",
      "",
      "## Chapter Heading",
      "",
      "He stared at the *beast* wall and **shouted** [loudly](https://example.com).",
    ].join("\n");

    const sentences = splitIntoSentences(raw);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]!.spokenText).toBe("Chapter Heading");
    expect(sentences[1]!.spokenText).toBe("He stared at the beast wall and shouted loudly.");
    // Offsets must slice back to the exact original text
    for (const s of sentences) {
      expect(raw.slice(s.start, s.end)).toBe(s.text);
    }
  });

  it("keeps Mr./Dr./etc. abbreviations, decimals, quotes, and ellipses intact", () => {
    const raw = [
      `"Mr. Harren and Dr. Vance checked 3.14 liters," Tomas said. "Wait... really?"`,
      `"Yes," she replied… Then she left.`,
    ].join("\n\n");

    const sentences = splitIntoSentences(raw);
    expect(sentences.map((s) => s.spokenText)).toEqual([
      `"Mr. Harren and Dr. Vance checked 3.14 liters," Tomas said.`,
      `"Wait... really?"`,
      `"Yes," she replied…`,
      "Then she left.",
    ]);
  });

  it("skips horizontal rules and empty punctuation lines", () => {
    const raw = "First line.\n\n---\n\n***\n\nSecond line.";
    const sentences = splitIntoSentences(raw);
    expect(sentences.map((s) => s.spokenText)).toEqual(["First line.", "Second line."]);
  });

  it("maps caret offsets to the containing or next sentence, wrapping at EOF", () => {
    const raw = "One sentence here. Two sentences here. Three sentences here.";
    const sentences = splitIntoSentences(raw);
    expect(sentences).toHaveLength(3);

    expect(findSentenceIndexAtCaret(sentences, 0)).toBe(0);
    expect(findSentenceIndexAtCaret(sentences, sentences[1]!.start + 4)).toBe(1);
    // Caret in the space right between sentence 0 and sentence 1 -> starts at sentence 1
    expect(findSentenceIndexAtCaret(sentences, sentences[0]!.end + 1)).toBe(1);
    expect(findSentenceIndexAtCaret(sentences, sentences[2]!.start)).toBe(2);
    // Past EOF -> restarts at 0
    expect(findSentenceIndexAtCaret(sentences, raw.length + 5)).toBe(0);
  });

  it("extracts selection sentences while preserving full-text offsets", () => {
    const raw = "Alpha one. Beta two. Gamma three.";
    const start = raw.indexOf("Beta");
    const end = raw.indexOf("Gamma") - 1;
    const selected = extractSelectionSentences(raw, start, end);
    expect(selected).toHaveLength(1);
    expect(selected[0]!.spokenText).toBe("Beta two.");
    expect(raw.slice(selected[0]!.start, selected[0]!.end)).toBe("Beta two.");
  });

  it("attributes quoted dialogue to a unique cast member and falls back when ambiguous", () => {
    const hints = buildCastHints(
      ["char:harren-kell", "char:tomas-brigg"],
      new Map([["char:harren-kell", "Harren Kell"]]),
    );
    const raw = [
      `"Eat your stew," Harren said mildly.`,
      `"Watch it," Tomas told Harren.`,
      "No quotes here, just Harren walking.",
    ].join("\n\n");

    const sentences = splitIntoSentences(raw, hints);
    expect(sentences[0]!.speakerCharId).toBe("char:harren-kell");
    expect(sentences[1]!.speakerCharId).toBeUndefined(); // ambiguous: both Tomas and Harren
    expect(sentences[2]!.speakerCharId).toBeUndefined(); // no quotes
  });

  it("cleanMarkdownForSpeech removes inline code, strikethrough, and images", () => {
    expect(cleanMarkdownForSpeech("![img](a.png) > Hello `world` ~~nope~~")).toBe(
      "Hello world nope",
    );
  });
});
