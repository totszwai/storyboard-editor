import { describe, expect, it } from "vitest";
import { centeredScrollTop, isScrollKey, nextFollowState } from "./autoFollow.js";

describe("nextFollowState", () => {
  it("pauses on a manual scroll and resumes on play, skip or Follow", () => {
    expect(nextFollowState(true, "user-scroll")).toBe(false);
    expect(nextFollowState(false, "user-scroll")).toBe(false);
    expect(nextFollowState(false, "play")).toBe(true);
    expect(nextFollowState(false, "skip")).toBe(true);
    expect(nextFollowState(false, "follow")).toBe(true);
    expect(nextFollowState(false, "stop")).toBe(true);
  });
});

describe("note click", () => {
  it("pauses auto-follow like a manual scroll", () => {
    expect(nextFollowState(true, "note-click")).toBe(false);
    expect(nextFollowState(false, "note-click")).toBe(false);
  });
});

describe("centeredScrollTop", () => {
  const box = { scrollTop: 100, clientHeight: 400, scrollHeight: 4000 };

  it("centers the target within the container", () => {
    expect(centeredScrollTop(box, 300, 20)).toBe(210);
  });

  it("clamps to the scroll range", () => {
    expect(centeredScrollTop({ ...box, scrollTop: 0 }, 10, 20)).toBe(0);
    expect(centeredScrollTop({ ...box, scrollTop: 3500 }, 480, 20)).toBe(3600);
  });
});

describe("isScrollKey", () => {
  it("treats navigation keys as manual scrolling", () => {
    expect(isScrollKey("PageDown")).toBe(true);
    expect(isScrollKey("a")).toBe(false);
  });
});
