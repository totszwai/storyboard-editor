/** Raw WebGPU peaks above this mean the vocoder output is corrupt (the known bug peaks near 3e5). */
export const WEBGPU_MAX_PEAK = 1.5;

/** Shown in the read-aloud bar after the WebGPU self-check falls back to WASM. */
export const WEBGPU_FALLBACK_MESSAGE = "WebGPU audio failed a check, switched to CPU";

export interface AudioCheck {
  peak: number;
  hasNonFinite: boolean;
}

/** Measure the raw peak of generated samples before any clamping. */
export function checkAudioSamples(samples: ArrayLike<number>): AudioCheck {
  let peak = 0;
  let hasNonFinite = false;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] ?? 0;
    if (!Number.isFinite(value)) {
      hasNonFinite = true;
      continue;
    }
    peak = Math.max(peak, Math.abs(value));
  }
  return { peak, hasNonFinite };
}

/** True when WebGPU output is corrupt and the sentence should be regenerated on WASM. */
export function shouldFallbackToWasm(samples: ArrayLike<number>): boolean {
  const { peak, hasNonFinite } = checkAudioSamples(samples);
  return hasNonFinite || peak > WEBGPU_MAX_PEAK;
}
