import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { sceneSnapshot, type ReportSource } from "~/screen-model";
import { loadChecker, type Checker, type Sample } from "./check";
import { fixtureSamples, runCheck } from "./run";

let checker: Checker;
beforeAll(async () => (checker = await loadChecker(readFileSync(new URL("../../public/check.wasm", import.meta.url)))));

/** 41 Samples a 0.75 s apart over the lookback of a Reading pinned at `pin`, prices 100..104 repeating. */
const samplesFor = (pin: number, n: number): Sample[] => Array.from({ length: n }, (_, i) => ({ timestamp: pin - 30 + Math.floor((i * 30) / (n - 1)), price: BigInt(100 + (i % 5)) }));

const pin = 1_000;
const report = (over: Partial<ReportSource["readings"][0]> = {}): ReportSource => ({
  readings: [
    { label: "Start Reading", address: "S", pinnedAt: pin, sampleCount: 41, emptySlices: 0, medianPrice: 102n, thin: false, ...over },
    { label: "End Reading", address: "E", pinnedAt: pin + 300, sampleCount: 41, emptySlices: 0, medianPrice: 102n, thin: false },
  ],
  topUp: { slot: 1, holders: [{ owner: "a", shares: 4_000_000n, paid: 2_000_000n }] },
});
const load = async (a: string) => samplesFor(a === "S" ? pin : pin + 300, 41);

describe("runCheck rereads the Samples and runs the crate", () => {
  it("passes an honest report", async () => expect(await runCheck(checker, report(), load)).toEqual({ ok: true }));
  it("catches a tampered median", async () => expect(await runCheck(checker, report({ medianPrice: 999n }), load)).toEqual({ ok: false, why: "Reading S: median" }));
  it("agrees with a Reading finalized late with no Samples: the Split stands", async () => {
    const r = report();
    r.readings[1] = { ...r.readings[1], sampleCount: 0, emptySlices: 6, medianPrice: 0n, thin: true };
    expect(await runCheck(checker, r, async a => (a === "S" ? samplesFor(pin, 41) : []))).toEqual({ ok: true });
  });
  it("reports an unreadable Sample log as an error, not as a disagreement", async () => {
    const r = await runCheck(checker, report(), async () => {
      throw new Error("log closed");
    });
    expect(r).toEqual({ error: "log closed" });
  });
});

describe("the fixture Split passes its own Check", () => {
  it("Samples synthesised from each fixture Reading recompute to what it claims", async () => {
    const m = sceneSnapshot("live").streams.flatMap(s => s.markets).find(x => x.id === "pnut2-thin")!;
    expect(await runCheck(checker, m.report!, fixtureSamples(m.report!))).toEqual({ ok: true });
  });
});
