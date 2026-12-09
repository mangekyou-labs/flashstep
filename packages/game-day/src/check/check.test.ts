import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadChecker, type Checker, type Evidence } from "./check";

let checker: Checker;
beforeAll(async () => {
  checker = await loadChecker(readFileSync(new URL("../../public/check.wasm", import.meta.url)));
});

const PIN = 1_000;
// 31 Samples, one a second: prices cycle 100,101,102 so the median is 101 (independent worked example).
const samples = Array.from({ length: 31 }, (_, i) => ({ timestamp: PIN - 30 + i, price: BigInt(100 + ((PIN - 30 + i) % 3)) }));
const claimed = { sampleCount: 31, emptySlices: 0, thin: false, medianPrice: 101n };
const reading = { address: "R1", pinnedAt: PIN, samples, claimed };

describe("the browser Check runs the maths crate", () => {
  it("agrees with an honest Reading", () => {
    expect(checker.checkReading(reading)).toBe("agrees");
  });
  it("catches a tampered median, count and thin flag", () => {
    expect(checker.checkReading({ ...reading, claimed: { ...claimed, medianPrice: 150n } })).toBe("median");
    expect(checker.checkReading({ ...reading, claimed: { ...claimed, sampleCount: 25 } })).toBe("sample-count");
    expect(checker.checkReading({ ...reading, claimed: { ...claimed, thin: true } })).toBe("thin");
  });
  it("computes the Split top-up as half a mock USDC a share", () => {
    expect(checker.topupUnits(7_000_000n)).toBe(3_500_000n);
  });
});

describe("checkReport covers both Readings and the top-up", () => {
  const ev: Evidence = {
    readings: [reading, { ...reading, address: "R2" }],
    topUp: { slot: 10, holders: [{ owner: "a", shares: 10_000_000n, paid: 5_000_000n }, { owner: "b", shares: 3_000_000n, paid: 1_500_000n }] },
  };
  it("says ok when everything recomputes", () => {
    expect(checker.checkReport(ev)).toEqual({ ok: true });
  });
  it("says the report disagrees when a Reading is tampered", () => {
    const bad = { ...ev, readings: [ev.readings[0], { ...reading, address: "R2", claimed: { ...claimed, medianPrice: 99n } }] };
    expect(checker.checkReport(bad)).toEqual({ ok: false, why: "Reading R2: median" });
  });
  it("says the report disagrees when the top-up pays a holder the wrong amount", () => {
    const bad = { ...ev, topUp: { ...ev.topUp!, holders: [{ owner: "a", shares: 10_000_000n, paid: 9_000_000n }] } };
    expect(checker.checkReport(bad)).toEqual({ ok: false, why: "Top-up for a" });
  });
});
