import { describe, expect, it } from "vitest";
import type { EntityDiffSummary } from "@storyboard-editor/changes";
import { buildSideBySideRows, buildUnifiedLines, diffWords } from "./wordDiff.js";
import {
  buildReviewGroups,
  flattenReviewItems,
  nextItemAfterEntity,
  resolveSelectedIndex,
  reviewActionForKey,
  stepReviewIndex,
} from "./reviewModel.js";

describe("diffWords", () => {
  it("marks only the changed words", () => {
    expect(diffWords("the quick brown fox", "the slow brown fox")).toEqual([
      { kind: "same", text: "the " },
      { kind: "remove", text: "quick" },
      { kind: "add", text: "slow" },
      { kind: "same", text: " brown fox" },
    ]);
  });

  it("handles empty sides", () => {
    expect(diffWords("", "hello")).toEqual([{ kind: "add", text: "hello" }]);
    expect(diffWords("hello", "")).toEqual([{ kind: "remove", text: "hello" }]);
  });
});

describe("buildSideBySideRows", () => {
  it("pairs removed and added lines with word highlights", () => {
    const rows = buildSideBySideRows([
      { kind: "context", text: "Intro." },
      { kind: "remove", text: "She ran home." },
      { kind: "add", text: "She walked home." },
      { kind: "add", text: "It was late." },
    ]);
    expect(rows).toHaveLength(3);
    expect(rows[0].leftKind).toBe("context");
    expect(rows[1].left).toEqual([
      { kind: "same", text: "She " },
      { kind: "remove", text: "ran" },
      { kind: "same", text: " home." },
    ]);
    expect(rows[1].right).toEqual([
      { kind: "same", text: "She " },
      { kind: "add", text: "walked" },
      { kind: "same", text: " home." },
    ]);
    expect(rows[2]).toMatchObject({ left: null, leftKind: "empty", rightKind: "add" });
  });

  it("builds unified lines with removals before additions", () => {
    const lines = buildUnifiedLines([
      { kind: "remove", text: "a b" },
      { kind: "add", text: "a c" },
    ]);
    expect(lines.map((line) => line.kind)).toEqual(["remove", "add"]);
  });
});

function makeDiff(id: string, fields: string[], bodyChanged: boolean): EntityDiffSummary {
  return {
    entity: { id, path: id, title: id, kind: "scene", revision: 3, data: { updated_by: "fable" }, body: "" },
    cursorRevision: 1,
    baselineSource: "snapshot",
    fieldDeltas: fields.map((fieldPath) => ({ fieldPath, before: 1, after: 2 })),
    bodyChanged,
    bodyDiffLines: [],
  };
}

describe("review navigation", () => {
  const items = flattenReviewItems(
    buildReviewGroups([makeDiff("scene:a", ["goal"], true), makeDiff("scene:b", [], false), makeDiff("char:c", ["role"], false)]),
  );

  it("builds one row per field or body, grouped by entity", () => {
    expect(items.map((item) => item.key)).toEqual([
      "scene:a::field:goal",
      "scene:a::body",
      "scene:b::none",
      "char:c::field:role",
    ]);
  });

  it("maps J/K/R unless typing or using modifiers", () => {
    expect(reviewActionForKey({ key: "j" }, { tagName: "DIV" })).toBe("next");
    expect(reviewActionForKey({ key: "K" }, null)).toBe("prev");
    expect(reviewActionForKey({ key: "r" }, { tagName: "BODY" })).toBe("mark");
    expect(reviewActionForKey({ key: "r" }, { tagName: "TEXTAREA" })).toBeNull();
    expect(reviewActionForKey({ key: "j" }, { tagName: "INPUT" })).toBeNull();
    expect(reviewActionForKey({ key: "j" }, { tagName: "DIV", isContentEditable: true })).toBeNull();
    expect(reviewActionForKey({ key: "r", ctrlKey: true }, null)).toBeNull();
  });

  it("steps within bounds", () => {
    expect(stepReviewIndex(0, 4, -1)).toBe(0);
    expect(stepReviewIndex(0, 4, 1)).toBe(1);
    expect(stepReviewIndex(3, 4, 1)).toBe(3);
    expect(stepReviewIndex(0, 0, 1)).toBe(0);
  });

  it("advances past every row of the marked entity", () => {
    expect(nextItemAfterEntity(items, 0, "scene:a")).toBe("scene:b::none");
    expect(nextItemAfterEntity(items, 3, "char:c")).toBe("scene:b::none");
    expect(nextItemAfterEntity(items.slice(0, 2), 1, "scene:a")).toBeNull();
  });

  it("resolves the selection after the list changes", () => {
    expect(resolveSelectedIndex(items, "scene:b::none", 0)).toBe(2);
    expect(resolveSelectedIndex(items, "gone", 9)).toBe(3);
    expect(resolveSelectedIndex([], "gone", 2)).toBe(0);
  });
});
