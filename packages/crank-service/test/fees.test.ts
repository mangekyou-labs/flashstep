import { describe, expect, it } from "vitest";
import { FeeGovernor, percentile75 } from "../src/fees.ts";

describe("percentile75", () => {
  it("takes the 75th percentile of recent fees, nearest rank", () => {
    expect(percentile75([1, 2, 3, 4])).toBe(3);
    expect(percentile75([0, 0, 0, 0, 100])).toBe(0);
    expect(percentile75([10, 20, 30, 40, 50, 60, 70, 80])).toBe(60);
  });
  it("is 0 with no data and ignores order", () => {
    expect(percentile75([])).toBe(0);
    expect(percentile75([4, 1, 3, 2])).toBe(3);
  });
});

describe("FeeGovernor", () => {
  const cuLimit = 50_000;
  it("charges the p75 price while the Reading's budget lasts, then falls to zero priority", () => {
    // budget 20_000 lamports; base fee 5_000 each, so priority room is what is left after bases
    const g = new FeeGovernor({ capLamports: 20_000, cuLimit, baseFeeLamports: 5_000, expectedTxs: 2 });
    // p75 of 100_000 microlamports/CU x 50_000 CU = 5_000 lamports of priority
    const first = g.next(100_000);
    expect(first.microLamportsPerCu).toBe(100_000);
    g.record(first);
    const second = g.next(100_000);
    expect(second.microLamportsPerCu).toBe(100_000);
    g.record(second); // 2 x (5_000 + 5_000) = 20_000: the cap
    expect(g.next(100_000).microLamportsPerCu).toBe(0);
    expect(g.spentLamports).toBe(20_000);
  });
  it("clamps one transaction's price so the remaining budget is never exceeded", () => {
    const g = new FeeGovernor({ capLamports: 12_000, cuLimit, baseFeeLamports: 5_000, expectedTxs: 2 });
    // 12_000 - 2 x 5_000 base = 2_000 left for priority, 1_000 a tx: at most 1_000 * 1e6 / 50_000 = 20_000
    expect(g.next(1_000_000).microLamportsPerCu).toBe(20_000);
  });
  it("reserves the base fee of every expected transaction before priority", () => {
    const g = new FeeGovernor({ capLamports: 15_000, cuLimit, baseFeeLamports: 5_000, expectedTxs: 3 });
    // three base fees take the whole cap, so no priority is affordable
    expect(g.next(1_000_000).microLamportsPerCu).toBe(0);
  });
});
