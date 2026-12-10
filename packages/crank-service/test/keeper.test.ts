import { type Address, address, generateKeyPairSigner, getAddressEncoder, type Instruction } from "@solana/kit";
import { DEVNET_MUSDC, FAUCET_DEMO_MINT, PREDICT_PROGRAM, marketPda, tokenAta } from "@flashstep/predict-client";
import { describe, expect, it } from "vitest";
import { MarketKeeper } from "../src/keeper.ts";
import { readingAddresses } from "../src/programs.ts";
import { encodeReading, MINT } from "./helpers.ts";

const READINGS = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
const T0 = 1_800_000_000;

/** A chain with a settable clock and a few accounts, and a sender that records what the keeper asks to send. */
async function world(collateralMint: Address = DEVNET_MUSDC) {
  const resolver = await generateKeyPairSigner();
  const sent: Instruction[][] = [];
  const accounts = new Map<string, Uint8Array>();
  let now = T0;
  const keeper = new MarketKeeper({
    resolver,
    readingsProgram: READINGS,
    collateralMint,
    chain: { getAccountData: async a => accounts.get(a) ?? null, getClockUnix: async () => now },
    send: async ixs => void sent.push(ixs),
    log: () => {},
  });
  return { keeper, resolver, sent, accounts, setNow: (n: number) => (now = n) };
}

describe("Market keeper: creating an Up or down market", () => {
  it("makes the resolver key the market's authority, opens at 50¢, and sets end_ts a Window after the start Reading", async () => {
    const w = await world();
    const r = await w.keeper.createUpOrDown({ marketId: 42n, coin: "$BONK", startPinnedAt: T0 + 400, windowMin: 5 });
    expect(r.market).toBe(await marketPda(42n));
    expect(r.endTs).toBe(T0 + 700);
    const init = w.sent[0].at(-1)!;
    expect(init.programAddress).toBe(PREDICT_PROGRAM);
    expect(init.accounts![0].address).toBe(w.resolver.address);
    const d = new DataView(init.data!.buffer, init.data!.byteOffset);
    expect(d.getBigInt64(16, true)).toBe(BigInt(T0 + 700));
    const nameLen = d.getUint32(24, true);
    expect(new TextDecoder().decode(init.data!.subarray(28, 28 + nameLen))).toBe("$BONK Up in 5 min");
    expect(d.getUint16(28 + nameLen, true)).toBe(5000);
  });

  it("creates the fee accounts the swap needs in the same transaction (authority and DAO mUSDC accounts)", async () => {
    const w = await world();
    await w.keeper.createUpOrDown({ marketId: 1n, coin: "$X", startPinnedAt: T0 + 400, windowMin: 15 });
    expect(w.sent[0]).toHaveLength(3);
  });

  it("refuses a 10 minute Window and a market too close to its Cutoff, sending nothing", async () => {
    const w = await world();
    await expect(w.keeper.createUpOrDown({ marketId: 1n, coin: "$X", startPinnedAt: T0 + 400, windowMin: 10 })).rejects.toThrow(/5 or 15/);
    await expect(w.keeper.createUpOrDown({ marketId: 1n, coin: "$X", startPinnedAt: T0, windowMin: 5 })).rejects.toThrow(/300/);
    expect(w.sent).toHaveLength(0);
  });
});

describe("Market keeper: the configured collateral mint", () => {
  it.each([["the faucet's Demo USDC", FAUCET_DEMO_MINT], ["the older Predict Demo USDC", DEVNET_MUSDC]])("opens and seeds in %s", async (_n, mint) => {
    const w = await world(mint);
    const other = mint === DEVNET_MUSDC ? FAUCET_DEMO_MINT : DEVNET_MUSDC;
    const { market } = await w.keeper.createUpOrDown({ marketId: 9n, coin: "$X", startPinnedAt: T0 + 400, windowMin: 5 });
    w.accounts.set(market, marketAccount(w.resolver.address, T0 + 700, 0n));
    w.setNow(T0 + 400);
    const { reading } = await readingAddresses(READINGS, { market, pinnedAt: T0 + 400 });
    w.accounts.set(reading, encodeReading({ market, mint: MINT, pinnedAt: T0 + 400, opener: w.resolver.address, median: 5n }));
    expect(await w.keeper.seed({ market, startPinnedAt: T0 + 400 })).toEqual({ seeded: true });
    const [open, seed] = w.sent;
    const touched = (ixs: Instruction[]) => ixs.flatMap(i => i.accounts ?? []).map(a => a.address);
    expect(touched(open)).toContain(mint);
    expect(touched(open)).toContain(await tokenAta(w.resolver.address, mint));
    expect(touched(open)).not.toContain(other);
    expect(touched(seed)).toContain(mint);
    expect(touched(seed)).not.toContain(other);
  });
});

describe("Market keeper: the seed", () => {
  const seeded = async (w: Awaited<ReturnType<typeof world>>, lZero: bigint) => {
    const market = await marketPda(9n);
    w.accounts.set(market, marketAccount(w.resolver.address, T0 + 700, lZero));
    return market;
  };

  it("does not deposit before the start lookback closes", async () => {
    const w = await world();
    const market = await seeded(w, 0n);
    w.setNow(T0 + 399);
    expect(await w.keeper.seed({ market, startPinnedAt: T0 + 400 })).toEqual({ seeded: false, reason: "lookback-open" });
    expect(w.sent).toHaveLength(0);
  });

  it("waits for the start Reading and deposits $50 once it is finalized", async () => {
    const w = await world();
    const market = await seeded(w, 0n);
    w.setNow(T0 + 400);
    const { reading } = await readingAddresses(READINGS, { market, pinnedAt: T0 + 400 });
    const start = { market, mint: MINT, pinnedAt: T0 + 400, opener: w.resolver.address, median: 5n };
    expect(await w.keeper.seed({ market, startPinnedAt: T0 + 400 })).toMatchObject({ seeded: false });
    w.accounts.set(reading, encodeReading({ ...start, finalized: false }));
    expect(await w.keeper.seed({ market, startPinnedAt: T0 + 400 })).toMatchObject({ seeded: false });
    expect(w.sent).toHaveLength(0);
    w.accounts.set(reading, encodeReading(start));
    expect(await w.keeper.seed({ market, startPinnedAt: T0 + 400 })).toEqual({ seeded: true });
    const dep = w.sent[0].at(-1)!;
    expect(new DataView(dep.data!.buffer, dep.data!.byteOffset).getBigUint64(8, true)).toBe(50_000_000n);
  });

  it("notices a stranger who seeded early (anyone may deposit) and does not top it up", async () => {
    const w = await world();
    const market = await seeded(w, 123n);
    w.setNow(T0 + 500);
    expect(await w.keeper.seed({ market, startPinnedAt: T0 + 400 })).toEqual({ seeded: false, reason: "early-seed" });
    expect(w.sent).toHaveLength(0);
  });

  it("does not seed when the start Reading came out thin", async () => {
    const w = await world();
    const market = await seeded(w, 0n);
    const { reading } = await readingAddresses(READINGS, { market, pinnedAt: T0 + 400 });
    w.accounts.set(reading, encodeReading({ market, mint: MINT, pinnedAt: T0 + 400, opener: w.resolver.address, thin: true, median: 5n }));
    w.setNow(T0 + 420);
    expect(await w.keeper.seed({ market, startPinnedAt: T0 + 400 })).toEqual({ seeded: false, reason: "thin-start" });
  });
});

describe("Market keeper: reporting the result from two Readings", () => {
  async function ready(w: Awaited<ReturnType<typeof world>>, startMedian: bigint, endMedian: bigint, over: { endThin?: boolean; endFinal?: boolean } = {}) {
    const market = await marketPda(9n);
    w.accounts.set(market, marketAccount(w.resolver.address, T0 + 700, 1n));
    const start = T0 + 400;
    const end = T0 + 730;
    const a = await readingAddresses(READINGS, { market, pinnedAt: start });
    const b = await readingAddresses(READINGS, { market, pinnedAt: end });
    w.accounts.set(a.reading, encodeReading({ market, mint: MINT, pinnedAt: start, opener: w.resolver.address, median: startMedian }));
    w.accounts.set(b.reading, encodeReading({ market, mint: MINT, pinnedAt: end, opener: w.resolver.address, median: endMedian, thin: over.endThin, finalized: over.endFinal }));
    return { market, start, end };
  }

  it("scripted price path: up resolves Yes, down resolves No, flat is a Split reported as No", async () => {
    for (const [s, e, side, outcome] of [
      [1_000n, 1_400n, 0, "yes"],
      [1_000n, 600n, 1, "no"],
      [1_000n, 1_000n, 1, "split"],
    ] as const) {
      const w = await world();
      const { market, start, end } = await ready(w, s, e);
      w.setNow(T0 + 735);
      const r = await w.keeper.resolve({ market, startPinnedAt: start, endPinnedAt: end });
      expect(r.outcome).toBe(outcome);
      const ix = w.sent[0][0];
      expect(ix.programAddress).toBe(PREDICT_PROGRAM);
      expect(ix.data![8]).toBe(side);
      expect(ix.accounts![0].address).toBe(w.resolver.address);
    }
  });

  it("reads the Readings from their own chain: the Readings program is on mainnet, Predict on devnet", async () => {
    const w = await world();
    const { market, start, end } = await ready(w, 1_000n, 1_400n);
    const readings = new Map([...w.accounts].filter(([k]) => k !== market));
    for (const k of readings.keys()) w.accounts.delete(k);
    const keeper = new MarketKeeper({
      resolver: w.resolver,
      readingsProgram: READINGS, collateralMint: DEVNET_MUSDC,
      chain: { getAccountData: async a => w.accounts.get(a) ?? null, getClockUnix: async () => T0 + 735 },
      readingsChain: { getAccountData: async a => readings.get(a) ?? null },
      send: async ixs => void w.sent.push(ixs),
      log: () => {},
    });
    expect((await keeper.resolve({ market, startPinnedAt: start, endPinnedAt: end })).outcome).toBe("yes");
  });

  it("will not report before the end Reading is final, or before the Cutoff", async () => {
    const w = await world();
    const { market, start, end } = await ready(w, 1n, 2n, { endFinal: false });
    w.setNow(T0 + 735);
    await expect(w.keeper.resolve({ market, startPinnedAt: start, endPinnedAt: end })).rejects.toThrow(/not finalized/);
    const w2 = await world();
    const r2 = await ready(w2, 1n, 2n);
    w2.setNow(T0 + 650);
    await expect(w2.keeper.resolve({ market: r2.market, startPinnedAt: r2.start, endPinnedAt: r2.end })).rejects.toThrow(/Cutoff/);
    expect(w.sent.length + w2.sent.length).toBe(0);
  });

  it("will not report a market it does not own", async () => {
    const w = await world();
    const { market, start, end } = await ready(w, 1n, 2n);
    w.accounts.set(market, marketAccount((await generateKeyPairSigner()).address, T0 + 700, 1n));
    w.setNow(T0 + 735);
    await expect(w.keeper.resolve({ market, startPinnedAt: start, endPinnedAt: end })).rejects.toThrow(/authority/);
  });
});

/** Bytes of a Predict Market account with the fields the keeper reads. */
function marketAccount(authority: Address, endTs: number, lZero: bigint, resolved = false): Uint8Array {
  const b = new Uint8Array(443);
  const v = new DataView(b.buffer);
  b.set(getAddressEncoder().encode(authority), 8);
  v.setBigInt64(184, BigInt(endTs), true);
  v.setBigUint64(192, lZero & 0xffff_ffff_ffff_ffffn, true);
  v.setBigUint64(200, lZero >> 64n, true);
  b[312] = resolved ? 1 : 0;
  return b;
}

describe("Market keeper: two hosts, one resolver key", () => {
  it("a duplicate resolve (the other host got there first) fails harmlessly: no throw, the market is read as resolved", async () => {
    const w = await world();
    const market = await marketPda(9n);
    const start = T0 + 400;
    const end = T0 + 730;
    w.accounts.set(market, marketAccount(w.resolver.address, T0 + 700, 1n));
    for (const [p, median] of [[start, 1_000n], [end, 1_400n]] as const) {
      const a = await readingAddresses(READINGS, { market, pinnedAt: p });
      w.accounts.set(a.reading, encodeReading({ market, mint: MINT, pinnedAt: p, opener: w.resolver.address, median }));
    }
    w.setNow(T0 + 735);
    const logs: Record<string, unknown>[] = [];
    // The send fails as Predict would for a second resolve, and by then the market reads as resolved.
    const keeper = new MarketKeeper({
      resolver: w.resolver,
      readingsProgram: READINGS, collateralMint: DEVNET_MUSDC,
      chain: { getAccountData: async a => w.accounts.get(a) ?? null, getClockUnix: async () => T0 + 735 },
      send: async () => {
        w.accounts.set(market, marketAccount(w.resolver.address, T0 + 700, 1n, true));
        throw new Error("custom program error: MarketAlreadyResolved");
      },
      log: e => logs.push(e),
    });
    const r = await keeper.resolve({ market, startPinnedAt: start, endPinnedAt: end });
    expect(r.outcome).toBe("yes");
    expect(logs.map(l => l.event)).toContain("duplicate-resolve");
  });

  it("a resolve that fails for another reason still throws", async () => {
    const w = await world();
    const market = await marketPda(9n);
    w.accounts.set(market, marketAccount(w.resolver.address, T0 + 700, 1n));
    for (const [p, median] of [[T0 + 400, 1n], [T0 + 730, 2n]] as const) {
      const a = await readingAddresses(READINGS, { market, pinnedAt: p });
      w.accounts.set(a.reading, encodeReading({ market, mint: MINT, pinnedAt: p, opener: w.resolver.address, median }));
    }
    const keeper = new MarketKeeper({
      resolver: w.resolver, readingsProgram: READINGS, collateralMint: DEVNET_MUSDC,
      chain: { getAccountData: async a => w.accounts.get(a) ?? null, getClockUnix: async () => T0 + 735 },
      send: async () => { throw new Error("rpc down"); }, log: () => {},
    });
    await expect(keeper.resolve({ market, startPinnedAt: T0 + 400, endPinnedAt: T0 + 730 })).rejects.toThrow(/rpc down/);
  });

  it("no new market opens while the Crank heartbeat is stale", async () => {
    const resolver = await generateKeyPairSigner();
    const sent: unknown[] = [];
    let open = false;
    const keeper = new MarketKeeper({
      resolver, readingsProgram: READINGS, collateralMint: DEVNET_MUSDC,
      chain: { getAccountData: async () => null, getClockUnix: async () => T0 },
      canOpenMarkets: async () => open,
      send: async i => void sent.push(i), log: () => {},
    });
    await expect(keeper.createUpOrDown({ marketId: 1n, coin: "$X", startPinnedAt: T0 + 400, windowMin: 5 })).rejects.toThrow(/Crank delayed/);
    expect(sent).toHaveLength(0);
    open = true;
    await keeper.createUpOrDown({ marketId: 1n, coin: "$X", startPinnedAt: T0 + 400, windowMin: 5 });
    expect(sent).toHaveLength(1);
  });

  it("rotating the resolver key is configuration: a market made under yesterday's key is not resolvable by today's", async () => {
    const w = await world(); // today's key
    const market = await marketPda(9n);
    w.accounts.set(market, marketAccount((await generateKeyPairSigner()).address, T0 + 700, 1n));
    w.setNow(T0 + 735);
    await expect(w.keeper.resolve({ market, startPinnedAt: T0 + 400, endPinnedAt: T0 + 730 })).rejects.toThrow(/authority/);
  });
});
