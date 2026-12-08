/**
 * Sample progress of a Reading, read from its SampleLog account bytes. The rule is the maths
 * crate's coverage rule: Samples inside [T - 30 s, T], 5 s slices, thin under 20 Samples or any
 * empty slice. Bytes come off the chain, so every read is bounds-checked.
 */
import type { ReadingProgress } from "~/screen-model";

export const LOOKBACK_SECS = 30;
export const SLICE_SECS = 5;
export const SLICES = LOOKBACK_SECS / SLICE_SECS;
export const MIN_SAMPLES = 20;

export function progressFromLog(data: Uint8Array, pinnedAt: number): ReadingProgress {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 44) throw new Error("SampleLog account is shorter than its header");
  const n = v.getUint32(40, true);
  if (data.length < 44 + n * 24) throw new Error("SampleLog account is shorter than its length says");
  const seen = new Set<number>();
  let samples = 0;
  for (let i = 0; i < n; i++) {
    const ts = Number(v.getBigInt64(52 + i * 24, true));
    if (ts < pinnedAt - LOOKBACK_SECS || ts > pinnedAt) continue;
    samples++;
    seen.add(Math.min(SLICES - 1, Math.floor((ts - (pinnedAt - LOOKBACK_SECS)) / SLICE_SECS)));
  }
  return { samples, needed: MIN_SAMPLES, slices: { filled: seen.size, total: SLICES } };
}
