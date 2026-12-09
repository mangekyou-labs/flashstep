import { marketPda } from "@flashstep/predict-client";
import { describe, expect, it } from "vitest";
import { planJob } from "../src/streamer-jobs.ts";
import type { StreamRecord } from "../src/streams.ts";

const NOW = 1_800_000_000;
const stream: StreamRecord = { id: "stream-1", platform: "twitch", platformUrl: "https://www.twitch.tv/devcook", mint: "BonkerMint1111111111111111111111111111111111", streamer: "W", code: "c", verified: true, ended: false, coin: "$BONKER" };
let id = 100n;
const ids = { next: () => id++ };

describe("planning the Crank's work for a menu choice", () => {
  it("Up or down: starts two minutes out, so it is created more than 300 s before its Cutoff", async () => {
    const p = await planJob({ now: NOW, choice: "updown-5", stream, ids });
    expect(p.job).toEqual({ kind: "updown", streamId: "stream-1", coin: "$BONKER", mint: stream.mint, marketId: "100", startPinnedAt: NOW + 120, windowMin: 5 });
    // Cutoff = start + 300, end Reading 30 s after it
    expect(p.endPinnedAt).toBe(NOW + 120 + 300 + 30);
    const market = await marketPda(100n);
    expect(p.lookbacks).toEqual([
      { market, mint: stream.mint, pinnedAt: NOW + 120 },
      { market, mint: stream.mint, pinnedAt: NOW + 450 },
    ]);
  });

  it("Up or down at 15 minutes", async () => {
    const p = await planJob({ now: NOW, choice: "updown-15", stream, ids });
    expect(p.job).toMatchObject({ kind: "updown", windowMin: 15 });
    expect(p.endPinnedAt).toBe(NOW + 120 + 900 + 30);
  });

  it("a pair: one opening Reading and one end Reading, both filed under the low market's address", async () => {
    const p = await planJob({ now: NOW, choice: "pair-20", stream, ids });
    const low = (p.job as { lowId: string }).lowId;
    const high = (p.job as { highId: string }).highId;
    expect(BigInt(high)).not.toBe(BigInt(low));
    expect(p.job).toMatchObject({ kind: "pair", menuBps: 8000, openingPinnedAt: NOW + 120, durationSecs: 3600 });
    expect(p.endPinnedAt).toBe(NOW + 120 + 3600 + 30);
    const lowAddr = await marketPda(BigInt(low));
    expect(p.lookbacks).toEqual([
      { market: lowAddr, mint: stream.mint, pinnedAt: NOW + 120 },
      { market: lowAddr, mint: stream.mint, pinnedAt: NOW + 120 + 3600 + 30 },
    ]);
  });

  it("the -50% / 2x pair uses menuBps 5000", async () => {
    expect((await planJob({ now: NOW, choice: "pair-50", stream, ids })).job).toMatchObject({ menuBps: 5000 });
  });

  it("never lets the choice carry a side: the job has no side or threshold field", async () => {
    for (const c of ["updown-5", "pair-20"] as const) {
      const keys = Object.keys((await planJob({ now: NOW, choice: c, stream, ids })).job);
      expect(keys.filter(k => /side|threshold|price|yes|no$/i.test(k))).toEqual([]);
    }
  });
});

import { forkPdas } from "@flashstep/predict-client";
import { keeperJob, planForkJob } from "../src/streamer-jobs.ts";

describe("planning on the fork: the Streamer signs, the Crank only samples", () => {
  it("Up or down: one leg, Readings filed under the FORK's market address", async () => {
    const p = await planForkJob({ now: NOW, choice: "updown-15", stream, ids });
    expect(p.fork).toBe(true);
    expect(p.plan).toEqual({ streamId: "stream-1", mint: stream.mint, startPinnedAt: NOW + 120, endPinnedAt: NOW + 120 + 930, legs: [{ marketId: String(p.plan!.legs[0].marketId), menu: "UpDown15", readingId: p.plan!.legs[0].marketId }] });
    const market = await forkPdas.market(BigInt(p.plan!.legs[0].marketId));
    expect(p.lookbacks).toEqual([
      { market, mint: stream.mint, pinnedAt: NOW + 120 },
      { market, mint: stream.mint, pinnedAt: NOW + 120 + 930 },
    ]);
  });

  it("a pair: Low then High, the High leg's Readings filed under the Low id", async () => {
    const p = await planForkJob({ now: NOW, choice: "pair-50", stream, ids });
    const [lo, hi] = p.plan!.legs;
    expect([lo.menu, hi.menu]).toEqual(["Pair50Low", "Pair50High"]);
    expect(hi.readingId).toBe(lo.marketId);
    expect(p.plan!.endPinnedAt).toBe(NOW + 120 + 3630);
    expect(p.lookbacks[0].market).toBe(await forkPdas.market(BigInt(lo.marketId)));
  });

  it("the keeper is handed nothing for a fork job and the whole job on the Predict path", async () => {
    const fork = await planForkJob({ now: NOW, choice: "updown-5", stream, ids });
    expect(keeperJob(fork)).toBeNull();
    const predict = await planJob({ now: NOW, choice: "updown-5", stream, ids });
    expect(keeperJob(predict)).toBe(predict.job);
  });
});
