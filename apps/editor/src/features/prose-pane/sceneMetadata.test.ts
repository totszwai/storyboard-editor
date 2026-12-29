import { describe, expect, it } from "vitest";
import { parseSceneMetadata, replaceProseAfterMetadata } from "./sceneMetadata.js";

const headerPassage = [
  "",
  "Status: Rough Draft v0.1 — 2026-12-28",
  "Passage 01 | Noon at the Copper Mill | POV: Kaelen Hagen | Time: Midday | Location: Lower-District Tavern | Purpose: Establish the crew.",
  "",
  "---",
  "",
  "The Copper Mill smelled of pork.",
  "",
].join("\n");

const headerFields = {
  status: "Rough Draft v0.1 — 2026-12-28",
  pov: "Kaelen Hagen",
  time: "Midday",
  location: "Lower-District Tavern",
  purpose: "Establish the crew.",
};

describe("parseSceneMetadata", () => {
  it("parses a plain header block and points proseStart at the first prose line", () => {
    const result = parseSceneMetadata(headerPassage);
    expect(result.metadata).toEqual({ title: "Passage 01 | Noon at the Copper Mill", ...headerFields });
    expect(headerPassage.slice(result.proseStart)).toBe("The Copper Mill smelled of pork.\n");
  });

  it("lets frontmatter fields win over the header block", () => {
    const result = parseSceneMetadata(headerPassage, {
      title: "Noon at the Copper Mill",
      canon_status: "brainstorm",
      pov: "char:kaelen-hagen",
      time_of_day: "Midday (noon)",
      staging: { location: "loc:copper-mill-tavern" },
      goal: "Share a meal.",
    });
    expect(result.metadata).toEqual({
      title: "Noon at the Copper Mill",
      status: "brainstorm",
      pov: "char:kaelen-hagen",
      time: "Midday (noon)",
      location: "loc:copper-mill-tavern",
      purpose: "Share a meal.",
    });
    expect(headerPassage.slice(result.proseStart)).toMatch(/^The Copper Mill/);
  });

  it("fills frontmatter gaps from the header block", () => {
    const result = parseSceneMetadata(headerPassage, { title: "Noon at the Copper Mill" });
    expect(result.metadata).toEqual({ title: "Noon at the Copper Mill", ...headerFields });
  });

  it("uses frontmatter alone when there is no header block", () => {
    const text = "Mira braced her boots.\n";
    expect(parseSceneMetadata(text, { pov: "char:mira-vance" })).toEqual({
      metadata: { title: undefined, status: undefined, pov: "char:mira-vance", time: undefined, location: undefined, purpose: undefined },
      proseStart: 0,
    });
  });

  it("leaves prose alone when there is no separator", () => {
    const text = "Note: tired\n\nHe walked on.\n";
    expect(parseSceneMetadata(text)).toEqual({ metadata: null, proseStart: 0 });
  });

  it("does not swallow a long block before a later scene break", () => {
    const text = "Note: one\nTwo.\nThree.\nFour.\nFive.\nSix.\nSeven.\n\n---\n\nAfter.\n";
    expect(parseSceneMetadata(text)).toEqual({ metadata: null, proseStart: 0 });
  });

  it("ignores a short block without any Key: Value pair", () => {
    const text = "A short epigraph.\n\n---\n\nAfter.\n";
    expect(parseSceneMetadata(text)).toEqual({ metadata: null, proseStart: 0 });
  });

  it("handles CRLF line endings", () => {
    const text = headerPassage.replace(/\n/g, "\r\n");
    const result = parseSceneMetadata(text);
    expect(result.metadata?.pov).toBe("Kaelen Hagen");
    expect(text.slice(result.proseStart)).toBe("The Copper Mill smelled of pork.\r\n");
  });
});

describe("replaceProseAfterMetadata", () => {
  it("keeps the header prefix byte-for-byte when the prose is edited", () => {
    const { proseStart } = parseSceneMetadata(headerPassage);
    const next = replaceProseAfterMetadata(headerPassage, proseStart, "Edited prose.\n");
    expect(next).toBe(headerPassage.slice(0, proseStart) + "Edited prose.\n");
    expect(next.startsWith("\nStatus: Rough Draft v0.1")).toBe(true);
  });
});


describe("header without separator", () => {
  const noSeparator = [
    "",
    "Status: Rough Draft v0.1 — 2026-12-29",
    "Passage 15 | Breakfast at the Hangar | POV: Evalyne | Time: Morning | Location: Hangar | Purpose: Reset the pace.",
    "",
    "After the shop, Kaelen brought her across.",
    "",
  ].join("\n");

  it("treats a leading Status header without --- as metadata", () => {
    const result = parseSceneMetadata(noSeparator);
    expect(result.metadata).toMatchObject({ status: "Rough Draft v0.1 — 2026-12-29", pov: "Evalyne", location: "Hangar" });
    expect(noSeparator.slice(result.proseStart)).toBe("After the shop, Kaelen brought her across.\n");
  });

  it("keeps the header bytes when the prose is edited", () => {
    const result = parseSceneMetadata(noSeparator);
    const saved = replaceProseAfterMetadata(noSeparator, result.proseStart, "New prose.\n");
    expect(saved).toBe(noSeparator.slice(0, noSeparator.indexOf("After the shop")) + "New prose.\n");
  });

  it("does not treat prose that merely contains Status: as a header", () => {
    const prose = "The mill was quiet.\nStatus: unclear\n";
    expect(parseSceneMetadata(prose).proseStart).toBe(0);
  });
});
