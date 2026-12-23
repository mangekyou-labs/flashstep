import { type Address, address, generateKeyPairSigner, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { lookbackRetryMs, type SamplerEvent, Sampler } from "../src/sampler.ts";
import { closeSamplesIx, curveAddress, readingAddresses, WORMHOLE_PROGRAM } from "../src/programs.ts";
import type { PythHistory } from "../src/pyth-history.ts";
import { deadEndpoint, encodeReading, fakeChain, MARKET, MINT, okEndpoint } from "./helpers.ts";

const programId = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
const PINNED = 2_000_000_000;

/** 75 slots of 400 ms covering the 30 s lookback, with a clock that follows them. */
async function run(endpoints: ReturnType<typeof okEndpoint>[], chainOver = {}, slotsN = 75) {
  const signer = await generateKeyPairSigner();
  const addr = await readingAddresses(programId, { market: MARKET, pinnedAt: PINNED });
  let slotIdx = 0;
  const events: SamplerEvent[] = [];
  const chain = fakeChain({
    getAccountData: async a => (a === addr.reading ? encodeReading({ market: MARKET, mint: MINT, pinnedAt: PINNED, opener: signer.address }) : new Uint8Array(100)),
    ...chainOver,
  });
  const sampler = new Sampler({
    programId,
    signer,
    chain,
    endpoints,
    pyth: { priceAccountAt: async () => MARKET },
    slots: async function* () {
      for (; slotIdx < slotsN; slotIdx++) yield 1000 + slotIdx;
      slotIdx = 1_000;
    },
    now: () => PINNED - 30 + Math.floor(slotIdx * 0.4),
    sleep: async () => {},
    log: e => events.push(e),
  });
  const result = await sampler.runLookback({ market: MARKET, mint: MINT, pinnedAt: PINNED });
  return { result, events };
}

describe("Sampler.runLookback", () => {
  it("sends one v0 Sample transaction per slot to every endpoint", async () => {
    const a: string[] = [];
    const b: string[] = [];
    const { result } = await run([okEndpoint("a", a), okEndpoint("b", b)]);
    expect(result.slotsSent).toBe(75);
    // 75 Samples, then the close_samples transaction
    expect(a).toHaveLength(76);
    // both RPCs got the same bytes for a slot, and no two slots' transactions are identical
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(76);
    // v0: the first byte of the message after the signatures is 0x80
    const raw = Buffer.from(a[0], "base64");
    expect(raw[0]).toBe(1);
    expect(raw[1 + 64]).toBe(0x80);
  });

  it("still produces a Reading when one RPC dies mid-lookback", async () => {
    const live: string[] = [];
    let n = 0;
    const flaky = { name: "flaky", send: async () => (++n > 30 ? Promise.reject(new Error("down")) : "sig") };
    const { result, events } = await run([flaky, okEndpoint("steady", live)]);
    expect(live).toHaveLength(76);
    expect(result.slotsLost).toBe(0);
    expect(result.reading.finalized).toBe(true);
    const failures = events.filter(e => e.type === "sent" && e.failed.length > 0);
    expect(failures.length).toBe(45);
  });

  it("counts a slot as lost only when every endpoint refuses it", async () => {
    const { result } = await run([deadEndpoint("a"), deadEndpoint("b")], {}, 10);
    expect(result.slotsLost).toBe(10);
    expect(result.slotsSent).toBe(0);
  });

  it("pays at most the per-Reading fee cap even when recent fees are huge", async () => {
    const { result, events } = await run([okEndpoint("a"), okEndpoint("b")], { getRecentFees: async () => [5_000_000_000] });
    expect(result.feesSpentLamports).toBeLessThanOrEqual(2_000_000);
    const sent = events.filter((e): e is Extract<SamplerEvent, { type: "sent" }> => e.type === "sent");
    expect(Math.max(...sent.map(e => e.microLamportsPerCu))).toBeGreaterThan(0);
  });

  it("skips the gap between the curve completing and the pool existing", async () => {
    const curveComplete = new Uint8Array(100);
    curveComplete[48] = 1;
    const sent: string[] = [];
    const signer = await generateKeyPairSigner();
    const addr = await readingAddresses(programId, { market: MARKET, pinnedAt: PINNED });
    const curve = await curveAddress(MINT);
    const { events } = await run(
      [okEndpoint("a", sent)],
      {
        getAccountData: async (a: Address) =>
          a === addr.reading ? encodeReading({ market: MARKET, mint: MINT, pinnedAt: PINNED, opener: signer.address }) : a === curve ? curveComplete : null,
      },
      5,
    );
    // only the close_samples transaction went out; no Sample could be taken with no pool
    expect(sent).toHaveLength(1);
    expect(events.some(e => e.type === "skipped")).toBe(true);
  });
});

describe("Sampler, back after the pin", () => {
  /** The Reading is finalized by the first transaction sent. */
  async function late(o: { clock: number; sponsored: boolean; history?: PythHistory; until?: (e: SamplerEvent) => boolean; /** Stop after this many waits. */ sleeps?: number }) {
    const signer = await generateKeyPairSigner();
    const addr = await readingAddresses(programId, { market: MARKET, pinnedAt: PINNED });
    const sent: string[] = [];
    const slept: number[] = [];
    const events: SamplerEvent[] = [];
    const stop = new AbortController();
    const sampler = new Sampler({
      programId, signer, endpoints: [okEndpoint("a", sent), okEndpoint("b")],
      chain: fakeChain({
        getClockUnix: async () => o.clock,
        getAccountData: async a => (a === addr.reading ? encodeReading({ market: MARKET, mint: MINT, pinnedAt: PINNED, opener: signer.address, finalized: sent.length > 0, thin: true }) : new Uint8Array(100)),
      }),
      pyth: { priceAccountAt: async () => (o.sponsored ? MARKET : Promise.reject(new Error("too far"))) },
      history: o.history,
      slots: async function* () { yield 1; },
      now: () => o.clock,
      sleep: async ms => {
        slept.push(ms);
        if (slept.length === o.sleeps) stop.abort();
      },
      log: e => {
        events.push(e);
        if (o.until?.(e)) stop.abort();
      },
    });
    const run = sampler.runLookback({ market: MARKET, mint: MINT, pinnedAt: PINNED }, stop.signal);
    return { run, sent, slept, events };
  }
  const unused: PythHistory = { updateNear: async () => { throw new Error("history was read"); } };

  it("uses the sponsored price while it still counts, even long after the pin", async () => {
    const { run, sent, events } = await late({ clock: PINNED + 3600, sponsored: true, history: unused });
    expect((await run).reading.finalized).toBe(true);
    expect(sent.length).toBeGreaterThan(0);
    expect(events.some(e => e.type.startsWith("late"))).toBe(false);
  });

  it("does not go back for a price while the sponsored one may still come", async () => {
    const stop = { polls: 0 };
    const history: PythHistory = { updateNear: async () => (stop.polls++, null) };
    const { run } = await late({ clock: PINNED + 30, sponsored: false, history, sleeps: 20 });
    await expect(run).rejects.toThrow("stopped");
    expect(stop.polls).toBe(0);
  });

  it("keeps trying, further apart each time, when no signed price is found", async () => {
    const { run, slept, events } = await late({ clock: PINNED + 31, sponsored: false, history: { updateNear: async () => null }, until: e => e.type === "late-failed" && e.attempts === 7 });
    await expect(run).rejects.toThrow("stopped before the Reading was finalized");
    expect(slept.filter(ms => ms >= 15_000)).toEqual([15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
    expect(events.filter(e => e.type === "late-failed")[0]).toMatchObject({ error: "no signed SOL/USD update found near the pin" });
  });

  it("asks for another update when posting one failed, and keeps RPC URLs out of the error", async () => {
    const seen: Set<string>[] = [];
    const history: PythHistory = {
      updateNear: async (_pin, tried) => {
        seen.push(tried!);
        throw new Error("Failed to parse URL from https://rpc.example/?api-key=SECRET");
      },
    };
    const { run, events } = await late({ clock: PINNED + 31, sponsored: false, history, until: e => e.type === "late-failed" && e.attempts === 2 });
    await expect(run).rejects.toThrow("stopped");
    expect(seen[0]).toBeInstanceOf(Set);
    expect(seen[1]).toBe(seen[0]);
    expect(JSON.stringify(events)).not.toContain("SECRET");
  });

  it("slows down when the sponsored price is accepted here but the Reading never finalizes", async () => {
    const signer = await generateKeyPairSigner();
    const slept: number[] = [];
    const stop = new AbortController();
    const sampler = new Sampler({
      programId, signer, endpoints: [okEndpoint("a")], pyth: { priceAccountAt: async () => MARKET },
      chain: fakeChain({ getAccountData: async () => encodeReading({ market: MARKET, mint: MINT, pinnedAt: PINNED, opener: signer.address, finalized: false }) }),
      slots: async function* () { yield 1; },
      now: () => PINNED + 1,
      sleep: async ms => void (slept.push(ms) === 125 && stop.abort()),
    });
    await expect(sampler.runLookback({ market: MARKET, mint: MINT, pinnedAt: PINNED }, stop.signal)).rejects.toThrow("stopped");
    expect(slept.slice(0, 119).every(ms => ms === 500)).toBe(true);
    expect(slept.slice(119).every(ms => ms === 15_000)).toBe(true);
  });

  it("closes the account it paid rent for even when reads fail right after it was made", async () => {
    const signer = await generateKeyPairSigner();
    const addr = await readingAddresses(programId, { market: MARKET, pinnedAt: PINNED });
    const stop = new AbortController();
    let vaa: Address | null = null;
    let open = false;
    let failing = 0;
    const endpoint = {
      name: "a",
      send: async (wire: string) => {
        const m = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(Buffer.from(wire, "base64")).messageBytes) as unknown as { staticAccounts: Address[]; instructions: { programAddressIndex: number }[] };
        const wormhole = m.instructions.filter(i => m.staticAccounts[i.programAddressIndex] === WORMHOLE_PROGRAM).length;
        if (wormhole === 3) (vaa = m.staticAccounts[1]), (open = true), (failing = 3);
        else if (wormhole === 1 && m.instructions.length === 1) open = false;
        return "sig";
      },
    };
    const sampler = new Sampler({
      programId, signer, endpoints: [endpoint],
      chain: fakeChain({
        getClockUnix: async () => PINNED + 31,
        getAccountData: async a => {
          if (a === addr.reading) return encodeReading({ market: MARKET, mint: MINT, pinnedAt: PINNED, opener: signer.address, finalized: false });
          if (failing > 0) throw (failing--, new Error("rpc down"));
          return a === vaa && open ? new Uint8Array(46).fill(2) : null;
        },
      }),
      pyth: { priceAccountAt: async () => Promise.reject(new Error("too far")) },
      history: { updateNear: async () => ({ vaa: new Uint8Array(100), guardianSet: MINT, postParams: new Uint8Array(90), publishTime: PINNED }) },
      slots: async function* () { yield 1; },
      now: () => PINNED + 31,
      sleep: async () => {},
      log: e => void (e.type === "late-failed" && stop.abort()),
    });
    await expect(sampler.runLookback({ market: MARKET, mint: MINT, pinnedAt: PINNED }, stop.signal)).rejects.toThrow("stopped");
    expect(vaa).not.toBeNull();
    expect(open).toBe(false);
  });

  it("retries a failed lookback each minute until the pin, then further apart", () => {
    expect([1, 5, 50].map(n => lookbackRetryMs(n, PINNED, PINNED))).toEqual([60_000, 60_000, 60_000]);
    expect([1, 2, 3, 7, 50].map(n => lookbackRetryMs(n, PINNED + 1, PINNED))).toEqual([60_000, 120_000, 240_000, 3_600_000, 3_600_000]);
  });

  it("refunds a Sample log to the key that opened it, after the day's key has changed", async () => {
    const ix = await closeSamplesIx({ programId, market: MARKET, mint: MINT, pinnedAt: PINNED, crank: MINT, opener: MARKET });
    expect(ix.accounts!.map(a => a.address).at(-1)).toBe(MARKET);
    expect(ix.accounts![0].address).toBe(MINT);
  });
});
