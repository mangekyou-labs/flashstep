import { describe, expect, it } from "vitest";
import { advancePair, memoryPairStore, type PairKeeper } from "../src/streamer-jobs.ts";
import type { PairJob } from "../src/streamer-jobs.ts";

const T0 = 1_800_000_000;
const job: PairJob = { kind: "pair", streamId: "stream-1", coin: "$X", mint: "M", lowId: "10", highId: "11", openingPinnedAt: T0 + 120, durationSecs: 3600, menuBps: 8000 };
const END = T0 + 120 + 3600 + 30;
const side = (m: string, t: bigint) => ({ market: m, thresholdLamports: t, thresholdUsd: 1, seedBps: 5000, capUsdc: 50 });

function setup(over: Partial<PairKeeper> = {}) {
  const calls: string[] = [];
  const resolved = new Set<string>();
  const keeper: PairKeeper = {
    openAbovePair: async a => {
      calls.push(`open:${a.marketIds.low}/${a.marketIds.high}:${a.menuBps}`);
      return { offered: true, readingKey: "LOWKEY", endTs: END - 30, endPinnedAt: END, low: side("L", 100n), high: side("H", 200n) } as never;
    },
    resolveAboveCap: async a => {
      calls.push(`resolve:${a.market}:${a.thresholdLamports}`);
      resolved.add(a.market);
      return { outcome: "yes" } as never;
    },
    marketState: async m => (resolved.has(m) ? "resolved" : "open"),
    resumeTopUp: async m => void calls.push(`resume:${m}`),
    ...over,
  };
  const refused: string[] = [];
  const clock = { now: T0 };
  const store = memoryPairStore();
  const pass = (role: "leader" | "standby" = "leader") =>
    advancePair(keeper, role, job, {
      now: () => clock.now,
      store,
      inputs: async () => ({ quoteLamports: 1n, priceHistory: [], coinFacts: { isMayhem: false, currentBuyPath: true } }),
      onNotOffered: m => void refused.push(m),
    });
  return { calls, clock, pass, refused, store };
}

describe("advancing a mirrored pair", () => {
  it("waits for the opening pin, then opens both sides once, and remembers the thresholds", async () => {
    const t = setup();
    await t.pass();
    expect(t.calls).toEqual([]);
    t.clock.now = T0 + 121;
    await t.pass();
    await t.pass();
    expect(t.calls).toEqual(["open:10/11:8000"]);
    expect((await t.store.load("10"))?.offered).toBe(true);
  });

  it("does nothing on a standby host", async () => {
    const t = setup();
    t.clock.now = END + 5;
    await t.pass("standby");
    expect(t.calls).toEqual([]);
  });

  it("keeps trying while the opening Reading is not finalized", async () => {
    let n = 0;
    const t = setup({
      openAbovePair: async () => {
        if (++n < 3) throw new Error("the opening Reading is not finalized yet");
        return { offered: true, readingKey: "K", endTs: END - 30, endPinnedAt: END, low: side("L", 1n), high: side("H", 2n) } as never;
      },
    });
    t.clock.now = T0 + 200;
    await t.pass();
    await t.pass();
    expect(await t.store.load("10")).toBeNull();
    await t.pass();
    expect((await t.store.load("10"))?.offered).toBe(true);
  });

  it("frees the Stream's slot when the pair is not offered, and never retries", async () => {
    let n = 0;
    const t = setup({
      openAbovePair: async () => {
        n++;
        return { offered: false, reason: "not-enough-liquidity", message: "Not enough liquidity" } as never;
      },
    });
    t.clock.now = T0 + 200;
    await t.pass();
    await t.pass();
    expect(n).toBe(1);
    expect(t.refused).toEqual(["Not enough liquidity"]);
  });

  it("treats missing market data as 'not offered' and frees the slot, rather than failing every pass", async () => {
    const t = setup();
    t.clock.now = T0 + 200;
    const pass = () =>
      advancePair({ openAbovePair: async () => { throw new Error("must not be called"); }, resolveAboveCap: async () => ({}) as never, marketState: async () => "open", resumeTopUp: async () => {} }, "leader", job, {
        now: () => t.clock.now,
        store: t.store,
        inputs: async () => { throw new Error("no feed"); },
        onNotOffered: m => void t.refused.push(m),
      });
    await pass();
    await pass();
    expect(t.refused).toEqual(["No market data for this coin, so the pair is not offered"]);
  });

  it("resolves each side from its own threshold after the end Reading, and only once", async () => {
    const t = setup();
    t.clock.now = T0 + 200;
    await t.pass();
    t.clock.now = END - 1;
    await t.pass();
    expect(t.calls.filter(c => c.startsWith("resolve"))).toEqual([]);
    t.clock.now = END;
    await t.pass();
    await t.pass();
    expect(t.calls.slice(-4)).toEqual(["resolve:L:100", "resolve:H:200", "resume:L", "resume:H"]);
  });

  it("a takeover host finishes a pair the other opened, from the shared store", async () => {
    const a = setup();
    a.clock.now = T0 + 200;
    await a.pass();
    const b = setup();
    await b.store.save("10", (await a.store.load("10"))!);
    b.clock.now = END + 1;
    await b.pass();
    expect(b.calls).toEqual(["resolve:L:100", "resolve:H:200"]);
  });
});
