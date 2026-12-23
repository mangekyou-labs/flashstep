import { type Address, address, generateKeyPairSigner, getAddressEncoder, type Instruction } from "@solana/kit";
import { DEVNET_MUSDC, marketPda, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { describe, expect, it } from "vitest";
import { MarketKeeper } from "../src/keeper.ts";
import { readingAddresses } from "../src/programs.ts";
import { encodeReading, MINT } from "./helpers.ts";

const READINGS = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
const T0 = 1_800_000_000;
const PIN = T0 - 10; // the opening Reading's pin, just passed
const SOL_USD = { price: 15_000_000_000n, exponent: -8 }; // $150
const COIN = { isMayhem: false, currentBuyPath: true };
const LAMPORTS = 1_000_000_000n;

/** 61 points a minute apart whose hourly volatility is 20%: alternating log returns of 0.2/sqrt(60). */
const hourlyVol = (sigma: number): [number, number][] => {
  const r = sigma / Math.sqrt(60);
  return Array.from({ length: 61 }, (_, i) => [PIN - 3600 + i * 60, Math.exp(r * (i % 2))]);
};

async function world(openOver: { cap?: bigint | null; thin?: boolean; finalized?: boolean; finalizedAt?: number } = {}) {
  const resolver = await generateKeyPairSigner();
  const sent: Instruction[][] = [];
  const accounts = new Map<string, Uint8Array>();
  const lowId = 70n;
  const highId = 71n;
  const low = await marketPda(lowId);
  const high = await marketPda(highId);
  for (const m of [low, high]) accounts.set(m, marketAcct(resolver.address, PIN + 3600, 0n));
  const { reading } = await readingAddresses(READINGS, { market: low, pinnedAt: PIN });
  const cap = openOver.cap === undefined ? 10_000n * LAMPORTS : openOver.cap; // $1.5M at $150
  accounts.set(reading, encodeReading({ market: low, mint: MINT, pinnedAt: PIN, opener: resolver.address, median: 5n, finalized: openOver.finalized, thin: openOver.thin, finalizedAt: openOver.finalizedAt, cap: cap ?? undefined, pyth: SOL_USD }));
  let now = T0;
  const keeper = new MarketKeeper({
    resolver,
    readingsProgram: READINGS,
    collateralMint: DEVNET_MUSDC,
    chain: { getAccountData: async a => accounts.get(a) ?? null, getClockUnix: async () => now },
    send: async ixs => void sent.push(ixs),
    log: () => {},
  });
  const req = (over: Record<string, unknown> = {}) => ({
    coin: "$BONK",
    marketIds: { low: lowId, high: highId },
    openingPinnedAt: PIN,
    durationSecs: 3600,
    menuBps: 8000,
    quoteLamports: 1_000n * LAMPORTS, // $150k: cap = 1.2% x $150k x 20% = $360
    priceHistory: hourlyVol(0.2),
    coinFacts: COIN,
    ...over,
  });
  return { keeper, resolver, sent, accounts, low, high, req, setNow: (n: number) => (now = n) };
}

function marketAcct(authority: Address, endTs: number, lZero: bigint, resolved = false): Uint8Array {
  const b = new Uint8Array(443);
  const v = new DataView(b.buffer);
  b.set(getAddressEncoder().encode(authority), 8);
  v.setBigInt64(184, BigInt(endTs), true);
  v.setBigUint64(192, lZero, true);
  b[312] = resolved ? 1 : 0;
  return b;
}

const initPrice = (ix: Instruction) => {
  const d = new DataView(ix.data!.buffer, ix.data!.byteOffset);
  const n = d.getUint32(24, true);
  return { bps: d.getUint16(28 + n, true), name: new TextDecoder().decode(ix.data!.subarray(28, 28 + n)), endTs: Number(d.getBigInt64(16, true)) };
};

describe("Above a market cap: opening a mirrored pair", () => {
  it("opens -20% and +20% together, each seeded at its own chance, ending at most 2 hours out", async () => {
    const w = await world();
    const r = await w.keeper.openAbovePair(w.req());
    if (!r.offered) throw new Error(r.message);
    expect(r.readingKey).toBe(w.low);
    expect(r.endTs).toBe(PIN + 3600);
    expect(r.endPinnedAt).toBe(PIN + 3630);
    expect([r.low.market, r.high.market]).toEqual([w.low, w.high]);
    // $1.5M now: thresholds $1.2M and $1.8M at $150 per SOL
    expect(r.low.thresholdLamports).toBe(8_000n * LAMPORTS);
    expect(r.high.thresholdLamports).toBe(12_000n * LAMPORTS);
    expect([r.low.seedBps, r.high.seedBps]).toEqual([8677, 1810]);
    expect(r.low.capUsdc).toBe(360_000_000);
    const inits = w.sent.map(t => t.find(i => i.programAddress === PREDICT_PROGRAM && i.data![0] !== undefined)!).slice(0, 2);
    expect(inits.map(initPrice)).toEqual([
      { bps: 8677, name: "$BONK above $1.2M cap by 09:00 UTC".replace("09:00", utc(PIN + 3600)), endTs: PIN + 3600 },
      { bps: 1810, name: "$BONK above $1.8M cap by 09:00 UTC".replace("09:00", utc(PIN + 3600)), endTs: PIN + 3600 },
    ]);
    // two creations then two $50 seeds
    expect(w.sent).toHaveLength(4);
    const dep = w.sent[2].at(-1)!;
    expect(new DataView(dep.data!.buffer, dep.data!.byteOffset).getBigUint64(8, true)).toBe(50_000_000n);
  });

  it("asking for the +20% side gives the same pair", async () => {
    const w = await world();
    const r = await w.keeper.openAbovePair(w.req({ menuBps: 12000 }));
    expect(r.offered && r.low.seedBps).toBe(8677);
  });

  it("offers neither side when one seed falls outside 10-90 cents (-50% and 2x on a calm coin)", async () => {
    const w = await world();
    const r = await w.keeper.openAbovePair(w.req({ menuBps: 5000 }));
    expect(r).toMatchObject({ offered: false, reason: "seed-out-of-range" });
    expect(w.sent).toHaveLength(0);
  });

  it("shows Not enough liquidity when the cap comes out under $50", async () => {
    const w = await world();
    const r = await w.keeper.openAbovePair(w.req({ quoteLamports: 10n * LAMPORTS }));
    expect(r).toMatchObject({ offered: false, reason: "not-enough-liquidity", message: "Not enough liquidity" });
    expect(w.sent).toHaveLength(0);
  });

  it("gives no Template to a mayhem coin, an older buy path, or a coin whose mint authority is not revoked", async () => {
    for (const [over, why] of [
      [{ coinFacts: { ...COIN, isMayhem: true } }, /mayhem/],
      [{ coinFacts: { ...COIN, currentBuyPath: false } }, /older buy path/],
    ] as const) {
      const w = await world();
      const r = await w.keeper.openAbovePair(w.req(over));
      expect(r).toMatchObject({ offered: false, reason: "no-template" });
      expect(!r.offered && r.message).toMatch(why);
      expect(w.sent).toHaveLength(0);
    }
    const w = await world({ cap: null }); // the Reading has no market cap when the mint authority is not revoked
    const r = await w.keeper.openAbovePair(w.req());
    expect(r).toMatchObject({ offered: false, reason: "no-template" });
    expect(!r.offered && r.message).toMatch(/mint authority/);
  });

  it("will not open on a thin or unfinalized opening Reading, or one ending more than 2 hours out", async () => {
    const w0 = await world({ thin: true });
    expect(await w0.keeper.openAbovePair(w0.req())).toMatchObject({ offered: false, reason: "thin-opening" });
    const w1 = await world({ finalizedAt: PIN + 121 }); // the Crank was down at the opening pin
    expect(await w1.keeper.openAbovePair(w1.req())).toMatchObject({ offered: false, reason: "late-opening" });
    expect(w1.sent).toHaveLength(0);
    const w = await world({ finalized: false });
    await expect(w.keeper.openAbovePair(w.req())).rejects.toThrow(/not finalized/);
    const w2 = await world();
    await expect(w2.keeper.openAbovePair(w2.req({ durationSecs: 7201 }))).rejects.toThrow(/2 hours/);
    expect(w.sent.length + w2.sent.length).toBe(0);
  });
});

describe("Above a market cap: reporting the result", () => {
  async function ended(w: Awaited<ReturnType<typeof world>>, endCap: bigint | null, over: { thin?: boolean } = {}) {
    const endPin = PIN + 3630;
    const { reading } = await readingAddresses(READINGS, { market: w.low, pinnedAt: endPin });
    w.accounts.set(reading, encodeReading({ market: w.low, mint: MINT, pinnedAt: endPin, opener: w.resolver.address, median: 5n, cap: endCap ?? undefined, thin: over.thin }));
    w.setNow(endPin + 5);
    return endPin;
  }

  it("resolves each market against its own threshold from the one end Reading", async () => {
    const w = await world();
    const endPin = await ended(w, 10_000n * LAMPORTS); // $1.5M: above $1.2M, below $1.8M
    const lo = await w.keeper.resolveAboveCap({ market: w.low, readingKey: w.low, thresholdLamports: 8_000n * LAMPORTS, endPinnedAt: endPin });
    const hi = await w.keeper.resolveAboveCap({ market: w.high, readingKey: w.low, thresholdLamports: 12_000n * LAMPORTS, endPinnedAt: endPin });
    expect([lo.outcome, hi.outcome]).toEqual(["yes", "no"]);
    expect(w.sent.map(t => t[0].data![8])).toEqual([0, 1]);
  });

  it("a thin end Reading is a Split, reported as No", async () => {
    const w = await world();
    const endPin = await ended(w, 10_000n * LAMPORTS, { thin: true });
    const r = await w.keeper.resolveAboveCap({ market: w.low, readingKey: w.low, thresholdLamports: 8_000n * LAMPORTS, endPinnedAt: endPin });
    expect(r).toMatchObject({ outcome: "split", why: "thin" });
    expect(w.sent[0][0].data![8]).toBe(1);
  });

  it("will not report before the Cutoff", async () => {
    const w = await world();
    const endPin = await ended(w, 1n);
    w.setNow(T0);
    await expect(w.keeper.resolveAboveCap({ market: w.low, readingKey: w.low, thresholdLamports: 1n, endPinnedAt: endPin })).rejects.toThrow(/Cutoff/);
  });
});

const utc = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
