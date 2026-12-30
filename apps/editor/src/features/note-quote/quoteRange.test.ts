import { describe, expect, it } from "vitest";
import type { NoteEntity } from "@storyboard-editor/repo";
import { bodyQuoteAnchor, findQuoteRange, locateNoteQuote } from "./quoteRange.js";

const text = "Alpha beta. Gamma delta.\n\nAlpha beta. Epsilon.";

describe("findQuoteRange", () => {
  it("finds an exact match", () => {
    expect(findQuoteRange(text, "Gamma delta.")).toEqual({ start: 12, end: 24 });
  });

  it("uses the first match when the quote repeats", () => {
    expect(findQuoteRange(text, "Alpha beta.")).toEqual({ start: 0, end: 11 });
  });

  it("uses the stored anchor offset to pick among repeats", () => {
    const second = text.lastIndexOf("Alpha beta.");
    expect(findQuoteRange(text, "Alpha beta.", second)).toEqual({ start: second, end: second + 11 });
    // Offsets stored against the full prose are shifted by the stripped metadata length.
    expect(findQuoteRange(text, "Alpha beta.", second + 40, 40)).toEqual({ start: second, end: second + 11 });
  });

  it("ignores a stored offset that does not point at the quote", () => {
    expect(findQuoteRange(text, "Alpha beta.", 3)).toEqual({ start: 0, end: 11 });
  });

  it("returns null when the quote is missing or empty", () => {
    expect(findQuoteRange(text, "Zeta")).toBeNull();
    expect(findQuoteRange(text, "")).toBeNull();
  });
});

describe("locateNoteQuote", () => {
  const note = (anchors: NoteEntity["anchors"]) => ({ anchors }) as NoteEntity;

  it("uses the body anchor on the open entity", () => {
    const target = note([
      { entity_id: "scene:other", field_path: "body", quote: "Alpha" },
      { entity_id: "scene:a", field_path: "body", quote: "Epsilon." },
    ]);
    expect(locateNoteQuote(target, "scene:a", text)).toEqual({ start: 38, end: 46 });
  });

  it("returns null for notes without a body quote and for stale quotes", () => {
    expect(bodyQuoteAnchor(note([{ entity_id: "scene:a", field_path: "turn", quote: "Alpha" }]), "scene:a")).toBeUndefined();
    expect(locateNoteQuote(note([{ entity_id: "scene:a", field_path: "body", quote: "Gone" }]), "scene:a", text)).toBeNull();
  });
});
