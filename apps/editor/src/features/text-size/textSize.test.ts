import { describe, expect, it } from "vitest";
import {
  applyTextSizeAction,
  clampTextSize,
  stepTextSize,
  textSizeActionForKey,
} from "./textSize.js";

describe("text size", () => {
  it("clamps to 90–150 and snaps to 5% steps", () => {
    expect(clampTextSize(100)).toBe(100);
    expect(clampTextSize(40)).toBe(90);
    expect(clampTextSize(400)).toBe(150);
    expect(clampTextSize(112)).toBe(110);
    expect(clampTextSize(Number.NaN)).toBe(100);
  });

  it("steps by 5% without leaving the range", () => {
    expect(stepTextSize(100, 1)).toBe(105);
    expect(stepTextSize(100, -1)).toBe(95);
    expect(stepTextSize(150, 1)).toBe(150);
    expect(stepTextSize(90, -1)).toBe(90);
  });

  it("maps Ctrl/Cmd shortcuts and resets to 100", () => {
    const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
      key: k,
      code: "",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...mods,
    });
    expect(textSizeActionForKey(key("=", { ctrlKey: true }))).toBe("increase");
    expect(textSizeActionForKey(key("+", { ctrlKey: true }))).toBe("increase");
    expect(textSizeActionForKey(key("-", { metaKey: true }))).toBe("decrease");
    expect(textSizeActionForKey(key("0", { ctrlKey: true }))).toBe("reset");
    expect(textSizeActionForKey(key("="))).toBeNull();
    expect(textSizeActionForKey(key("-", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(applyTextSizeAction(140, "reset")).toBe(100);
  });
});
