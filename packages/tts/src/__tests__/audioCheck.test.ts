import { describe, expect, it } from "vitest";
import { checkAudioSamples, shouldFallbackToWasm } from "../audioCheck.js";

describe("shouldFallbackToWasm", () => {
  it("accepts normal speech peaks", () => {
    expect(shouldFallbackToWasm(new Float32Array([0, 0.3, -0.76, 0.5]))).toBe(false);
  });

  it("accepts peaks up to the 1.5 limit", () => {
    expect(shouldFallbackToWasm([0.2, -1.5])).toBe(false);
  });

  it("rejects peaks above 1.5", () => {
    expect(shouldFallbackToWasm([0.2, -1.51])).toBe(true);
  });

  it("rejects the corrupt WebGPU output with peaks near 3e5", () => {
    expect(shouldFallbackToWasm([1200, -309315, 42])).toBe(true);
  });

  it("rejects NaN samples even when the peak is normal", () => {
    expect(shouldFallbackToWasm([0.3, Number.NaN, -0.2])).toBe(true);
  });

  it("rejects infinite samples", () => {
    expect(shouldFallbackToWasm([0.3, Number.POSITIVE_INFINITY])).toBe(true);
  });

  it("reports the raw peak and non-finite flag", () => {
    expect(checkAudioSamples([0.1, -0.9, Number.NaN])).toEqual({ peak: 0.9, hasNonFinite: true });
  });
});
