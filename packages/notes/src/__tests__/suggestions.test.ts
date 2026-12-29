import { describe, expect, it } from "vitest";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import {
  buildSuggestionContext,
  createNote,
  evaluateSuggestion,
  matchSuggestionQuote,
  replaceRange,
  setNoteStatus,
  validateNoteFrontmatter,
} from "../index.js";

const PROSE = "Rain hammered the iron catwalk. She kept one hand on the brass release. The brass release was cold.";

function repoFiles(prose = PROSE): VirtualFile[] {
  return [
    {
      path: "chapters/harbor/scene-01.md",
      content: ["---", "id: scene:sluice-gate", "title: Sluice Gate", "revision: 2", "---", "", prose, ""].join("\n"),
    },
  ];
}

function suggestionNote(anchor: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const result = createNote(
    {
      title: "fix release",
      author: "muse",
      kind: "suggestion",
      anchors: [anchor as never],
      body: "Repeated noun.",
      createdAt: "2026-12-29T12:00:00Z",
      suggestion: { proposed_text: "lever", reason: "clarity" },
    },
    [],
  );
  if (Object.keys(extra).length === 0) return result;
  return result;
}

describe("suggestion notes", () => {
  const base = {
    id: "note:20261229-fix-release",
    author: "muse",
    created_at: "2026-12-29T12:00:00Z",
    kind: "suggestion",
    status: "open",
    anchors: [{ entity_id: "scene:sluice-gate", field_path: "body", quote: "brass release" }],
    proposed_text: "lever",
    reason: "clarity",
  };

  it("validates suggestion frontmatter and stays backward compatible", () => {
    expect(validateNoteFrontmatter(base)).toEqual([]);
    expect(validateNoteFrontmatter({ ...base, severity: "low", status: "resolved", resolution: "accepted", resolved_by: "eric" })).toEqual([]);
    expect(validateNoteFrontmatter({ ...base, anchors: [{ ...base.anchors[0], start: 3, end: 16, prefix: "the ", suffix: "." }] })).toEqual([]);
    const { proposed_text: _p, ...missingProposed } = base;
    expect(validateNoteFrontmatter(missingProposed).length).toBeGreaterThan(0);
    expect(validateNoteFrontmatter({ ...base, reason: "spelling" }).length).toBeGreaterThan(0);
    expect(validateNoteFrontmatter({ ...base, anchors: [{ entity_id: "scene:sluice-gate" }] }).length).toBeGreaterThan(0);
    const { proposed_text: _q, reason: _r, ...legacy } = base;
    expect(validateNoteFrontmatter({ ...legacy, kind: "question" })).toEqual([]);
  });

  it("writes suggestion fields when creating a note", () => {
    const { file } = suggestionNote({ entity_id: "scene:sluice-gate", field_path: "body", quote: "iron catwalk" });
    expect(file.content).toContain("kind: suggestion");
    expect(file.content).toContain("proposed_text: lever");
    expect(file.content).toContain("reason: clarity");
  });

  it("matches exact quotes and uses offsets or context for repeats", () => {
    expect(matchSuggestionQuote(PROSE, { entity_id: "scene:sluice-gate", quote: "iron catwalk" })).toEqual({
      status: "matched",
      start: PROSE.indexOf("iron catwalk"),
      end: PROSE.indexOf("iron catwalk") + "iron catwalk".length,
    });
    const second = PROSE.lastIndexOf("brass release");
    expect(
      matchSuggestionQuote(PROSE, { entity_id: "scene:sluice-gate", quote: "brass release", start: second }),
    ).toEqual({ status: "matched", start: second, end: second + "brass release".length });
    expect(
      matchSuggestionQuote(PROSE, { entity_id: "scene:sluice-gate", quote: "brass release", prefix: "The " }),
    ).toEqual({ status: "matched", start: second, end: second + "brass release".length });
    const context = buildSuggestionContext(PROSE, second, second + "brass release".length);
    expect(context.start).toBe(second);
    expect(context.prefix?.endsWith("The ")).toBe(true);
  });

  it("marks suggestions stale when the quote changed, vanished, or became ambiguous", () => {
    expect(matchSuggestionQuote(PROSE, { entity_id: "scene:sluice-gate", quote: "brass release" }).status).toBe("stale");
    expect(matchSuggestionQuote(PROSE, { entity_id: "scene:sluice-gate", quote: "iron  catwalk" }).status).toBe("stale");

    const { note } = suggestionNote({ entity_id: "scene:sluice-gate", field_path: "body", quote: "iron catwalk" });
    const fresh = evaluateSuggestion(note, indexStoryFiles(repoFiles()));
    expect(fresh.match.status).toBe("matched");
    const edited = evaluateSuggestion(note, indexStoryFiles(repoFiles(PROSE.replace("iron catwalk", "steel catwalk"))));
    expect(edited.match.status).toBe("stale");
    const missing = evaluateSuggestion(note, indexStoryFiles([]));
    expect(missing.match.status).toBe("stale");
  });

  it("records accepted and rejected resolutions and clears them on reopen", () => {
    const { note } = suggestionNote({ entity_id: "scene:sluice-gate", field_path: "body", quote: "iron catwalk" });
    const accepted = setNoteStatus(note, "resolved", { resolution: "accepted", resolvedBy: "eric" });
    expect(accepted.file.content).toContain("resolution: accepted");
    expect(accepted.file.content).toContain("resolved_by: eric");
    expect(accepted.file.content).toContain("Repeated noun.");
    const rejected = setNoteStatus(note, "resolved", { resolution: "rejected", resolvedBy: "fable" });
    expect(rejected.file.content).toContain("resolution: rejected");
    const reopened = setNoteStatus(accepted.note, "open");
    expect(reopened.file.content).not.toContain("resolution:");
    expect(reopened.file.content).not.toContain("resolved_by:");
  });

  it("replaces only the matched span", () => {
    expect(replaceRange("a b c", 2, 3, "x")).toBe("a x c");
  });
});
