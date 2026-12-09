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
