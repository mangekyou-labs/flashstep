import { describe, expect, it } from "vitest";
import { decideUpOrDown, minOutput, planUpOrDown, UP_OR_DOWN_WINDOWS_MIN, winningSideFor } from "../src/index.ts";

const reading = (medianPrice: bigint, over: { thin?: boolean; finalized?: boolean } = {}) => ({ medianPrice, thin: false, finalized: true, ...over });

describe("Up or down result from two Readings", () => {
  // a scripted price path: the start Reading is the median of the first lookback, the end of the last
  const medianOf = (xs: bigint[]) => [...xs].sort((a, b) => (a < b ? -1 : 1))[Math.floor(xs.length / 2)];
  const path = (from: bigint, steps: bigint[]) => steps.map((s, i) => from + s * BigInt(i));

  it("reports YES when the coin is higher at the end, NO when lower, Split on a Tie", () => {
    const start = medianOf(path(1_000_000n, [0n, 0n, 0n]));
    expect(decideUpOrDown(reading(start), reading(medianOf(path(1_000_000n, [10n, 10n, 10n]))))).toEqual({ outcome: "yes" });
    expect(decideUpOrDown(reading(start), reading(medianOf(path(1_000_000n, [-10n, -10n, -10n]))))).toEqual({ outcome: "no" });
    expect(decideUpOrDown(reading(5n), reading(5n))).toMatchObject({ outcome: "split", why: "tie" });
  });

  it("is a Split when either Reading is thin, and refuses an unfinalized Reading", () => {
    expect(decideUpOrDown(reading(5n, { thin: true }), reading(9n))).toMatchObject({ outcome: "split", why: "thin" });
    expect(decideUpOrDown(reading(5n), reading(9n, { thin: true }))).toMatchObject({ outcome: "split", why: "thin" });
    expect(() => decideUpOrDown(reading(5n), reading(9n, { finalized: false }))).toThrow(/not finalized/);
  });

  it("maps to Predict's two sides: a Split resolves No (the crank tops up YES holders later)", () => {
    expect(winningSideFor({ outcome: "yes" })).toBe("Yes");
    expect(winningSideFor({ outcome: "no" })).toBe("No");
    expect(winningSideFor({ outcome: "split", why: "tie" })).toBe("No");
  });
});

describe("planning an Up or down market", () => {
  it("offers 5 and 15 minute Windows only", () => {
    expect(UP_OR_DOWN_WINDOWS_MIN).toEqual([5, 15]);
    for (const w of [1, 10, 30, 120]) expect(() => planUpOrDown({ now: 1000, startPinnedAt: 2000, windowMin: w })).toThrow(/5 or 15/);
  });

  it("sets the Cutoff a Window after the start Reading and seeds when the start lookback closes", () => {
    const p = planUpOrDown({ now: 1_000, startPinnedAt: 1_200, windowMin: 5 });
    expect(p).toMatchObject({ endTs: 1_500, seedAt: 1_200, endPinnedAt: 1_530 });
    expect(planUpOrDown({ now: 1_000, startPinnedAt: 1_200, windowMin: 15 }).endTs).toBe(2_100);
  });

  it("refuses to create a market within 300 s of its Cutoff (Predict would reject it)", () => {
    expect(() => planUpOrDown({ now: 1_000, startPinnedAt: 1_000, windowMin: 5 })).toThrow(/300/);
    expect(() => planUpOrDown({ now: 1_001, startPinnedAt: 1_300, windowMin: 5 })).not.toThrow();
  });
});

describe("min_output", () => {
  it("is the simulated output less the tolerance, 2% by default, rounded down", () => {
    expect(minOutput(10_000_000n)).toBe(9_800_000n);
    expect(minOutput(10_000_000n, 100)).toBe(9_900_000n);
    expect(minOutput(7n, 200)).toBe(6n); // 6.86 rounds down
    expect(minOutput(0n)).toBe(0n);
  });
  it("rejects a tolerance outside 0-100%", () => {
    expect(() => minOutput(1n, -1)).toThrow();
    expect(() => minOutput(1n, 10_001)).toThrow();
  });
});
