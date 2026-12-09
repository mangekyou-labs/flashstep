import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEVNET_MUSDC, createAtaIdempotentIx, marketPda, tokenAta } from "@flashstep/predict-client";
import { type Address, address, generateKeyPairSigner, getAddressEncoder, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { MarketKeeper, memoryTopUpStore, type TopUpSnapshot } from "../src/keeper.ts";
import { readingAddresses } from "../src/programs.ts";
import { encodeReading, MINT } from "./helpers.ts";
import { fileTopUpStore } from "../src/topup.ts";

const READINGS = address("6hiKd72ZsSbxwphLxefNi1Vvg311P4Re7g7GUo1Cd7fN");
const T0 = 1_800_000_000;
const START = T0 + 400;
const END = T0 + 730;
const YES_MINT = address("Sysvar1nstructions1111111111111111111111111");

function marketAccount(authority: Address, resolved: boolean): Uint8Array {
  const b = new Uint8Array(443);
  const v = new DataView(b.buffer);
  b.set(getAddressEncoder().encode(authority), 8);
  b.set(getAddressEncoder().encode(YES_MINT), 80);
  v.setBigInt64(184, BigInt(T0 + 700), true);
  v.setBigUint64(192, 1n, true);
  b[312] = resolved ? 1 : 0;
  return b;
}

async function world(o: { start: bigint; end: bigint; endThin?: boolean; batchSize?: number; failSend?: (n: number, priorFailures: number) => boolean }) {
  const resolver = await generateKeyPairSigner();
  const [alice, bob] = [address("11111111111111111111111111111112"), address("11111111111111111111111111111113")];
  const market = await marketPda(9n);
  const accounts = new Map<string, Uint8Array>([[market, marketAccount(resolver.address, false)]]);
  for (const [t, m, thin] of [[START, o.start, false], [END, o.end, o.endThin]] as const) {
    const { reading } = await readingAddresses(READINGS, { market, pinnedAt: t });
    accounts.set(reading, encodeReading({ market, mint: MINT, pinnedAt: t, opener: resolver.address, median: m, thin }));
  }
  const sent: Instruction[][] = [];
  const events: string[] = [];
  const published: TopUpSnapshot[] = [];
  let slot = 500;
  let holderReads = 0;
  let failures = 0;
  const store = memoryTopUpStore();
  const mk = () =>
    new MarketKeeper({
      resolver,
      readingsProgram: READINGS,
      collateralMint: DEVNET_MUSDC,
      chain: { getAccountData: async a => accounts.get(a) ?? null, getClockUnix: async () => T0 + 735 },
      send: async ixs => {
        if (o.failSend?.(sent.length, failures)) throw (failures++, new Error("rpc down"));
        sent.push(ixs);
        events.push(ixs[0].programAddress === address("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y") ? "resolve" : "transfer");
        if (events.at(-1) === "resolve") accounts.set(market, marketAccount(resolver.address, true));
        slot += 3;
      },
      log: () => {},
      topUp: {
        batchSize: o.batchSize ?? 6,
        getSlot: async () => slot,
        yesHolders: async (mint, minSlot) => {
          holderReads++;
          expect(mint).toBe(YES_MINT);
          return { slot: minSlot, holders: [
            { owner: alice, amount: 10_000_000n },
            { owner: alice, amount: 2_000_000n }, // a second token account of the same owner
            { owner: bob, amount: 4_000_000n },
            { owner: market, amount: 50_000_000n }, // the pool's own YES
            { owner: resolver.address, amount: 0n },
          ] };
        },
        store: { ...store, save: async s => (published.push(structuredClone(s)), store.save(s)) },
      },
    });
  return { mk, resolver, alice, bob, market, sent, events, published, slot: () => slot, holderReads: () => holderReads };
}

const transfers = (sent: Instruction[][]) => sent.slice(1).flatMap(tx => tx.filter(i => i.data?.[0] === 3 && i.data.length === 9));
const amountOf = (i: Instruction) => new DataView(i.data!.buffer, i.data!.byteOffset).getBigUint64(1, true);

describe("Split top-up by our crank", () => {
  it("a Tie resolves No, snapshots YES holders after the resolve (not the pool's), and pays 0.5 mock USDC a share", async () => {
    const w = await world({ start: 1_000n, end: 1_000n });
    const r = await w.mk().resolve({ market: w.market, startPinnedAt: START, endPinnedAt: END });
    expect(r).toEqual({ outcome: "split", why: "tie" });
    expect(w.events[0]).toBe("resolve");
    const snap = w.published.find(s => s.slot !== null)!;
    expect(snap.why).toBe("tie");
    expect(snap.slot).toBeGreaterThanOrEqual(503); // after the resolve landed at slot 503
    expect(snap.holders.map(h => [h.owner, h.shares, h.paid])).toEqual([
      [w.alice, 12_000_000n, 6_000_000n],
      [w.bob, 4_000_000n, 2_000_000n],
    ]);
    const t = transfers(w.sent);
    expect(t.map(amountOf)).toEqual([6_000_000n, 2_000_000n]);
    expect(t[0].accounts![0].address).toBe(await tokenAta(w.resolver.address, DEVNET_MUSDC));
    expect(t[0].accounts![1].address).toBe(await tokenAta(w.alice, DEVNET_MUSDC));
    // the holder's token account is created in the same transaction, before the transfer
    expect(w.sent[1][0]).toEqual(await createAtaIdempotentIx(w.resolver.address, w.alice, DEVNET_MUSDC));
    expect(w.published.at(-1)!.holders.every(h => h.done)).toBe(true);
  });

  it("thin data is a Split too, and is labelled as such", async () => {
    const w = await world({ start: 1_000n, end: 2_000n, endThin: true });
    expect(await w.mk().resolve({ market: w.market, startPinnedAt: START, endPinnedAt: END })).toEqual({ outcome: "split", why: "thin" });
    expect(w.published.find(s => s.slot !== null)!.why).toBe("thin");
  });

  it("batches the transfers", async () => {
    const w = await world({ start: 1_000n, end: 1_000n, batchSize: 1 });
    await w.mk().resolve({ market: w.market, startPinnedAt: START, endPinnedAt: END });
    expect(w.sent).toHaveLength(3); // resolve, then one transaction per holder
  });

  it("Yes and No resolve pay nothing extra and read no holders", async () => {
    for (const end of [1_400n, 600n]) {
      const w = await world({ start: 1_000n, end });
      await w.mk().resolve({ market: w.market, startPinnedAt: START, endPinnedAt: END });
      expect(w.sent).toHaveLength(1);
      expect(w.holderReads()).toBe(0);
    }
  });

  it("resumes after a failed batch and never pays a holder twice", async () => {
    const w = await world({ start: 1_000n, end: 1_000n, batchSize: 1, failSend: (n, tries) => n === 2 && tries === 0 });
    await expect(w.mk().resolve({ market: w.market, startPinnedAt: START, endPinnedAt: END })).rejects.toThrow("rpc down");
    expect(transfers(w.sent)).toHaveLength(1);
    await w.mk().resumeTopUp(w.market);
    expect(transfers(w.sent).map(amountOf)).toEqual([6_000_000n, 2_000_000n]);
    await w.mk().resumeTopUp(w.market); // already complete: nothing more
    expect(transfers(w.sent)).toHaveLength(2);
    expect(w.holderReads()).toBe(1); // the snapshot was taken once
  });
});


it("keeps one Split holder snapshot across overlapping Cranks and late pending saves", async () => {
  const dir = await mkdtemp(join(tmpdir(), "split-snapshot-"));
  try {
    const store = fileTopUpStore(dir);
    const market = await marketPda(10n);
    const pending: TopUpSnapshot = { market, why: "tie", slot: null, yesMint: null, holders: [] };
    const snapshot = (slot: number, shares: bigint): TopUpSnapshot => ({
      ...pending, slot, yesMint: YES_MINT, batchSize: 6,
      holders: [{ owner: MINT, shares, paid: shares / 2n, done: false }],
    });
    await store.save(pending);
    const [one, two] = await Promise.all([
      store.capture!(snapshot(500, 4n)),
      fileTopUpStore(dir).capture!(snapshot(501, 8n)),
    ]);
    expect(one).toEqual(two);
    expect(await store.load(market)).toEqual(one);
    await store.save({ ...one, holders: one.holders.map(holder => ({ ...holder, done: true })) });
    await store.save(pending);
    expect((await fileTopUpStore(dir).load(market))?.holders[0]).toEqual({ ...one.holders[0], done: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
