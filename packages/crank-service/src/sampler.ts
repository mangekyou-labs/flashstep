/**
 * The Sampler role: for one scheduled lookback, send a Sample every slot as a v0 transaction to
 * every staked RPC, then finalize the Reading and close its Sample log.
 *
 * Every Sample is read on chain at the slot it lands in, so a transaction that lands late is
 * recorded with that later slot and that slot's price. The Sampler never carries a price.
 */
import { type Address, type Instruction, type TransactionSigner } from "@solana/kit";
import { curveIsComplete, decodeReading, decodeSampleLog, poolVaults, type ReadingAccount } from "./accounts.ts";
import { type Blockhash, buildWireTx } from "./tx.ts";
import type { Chain, Endpoint } from "./chain.ts";
import { FeeGovernor, percentile75 } from "./fees.ts";
import {
  canonicalPoolAddress,
  closeSamplesIx,
  curveAddress,
  finalizeReadingIx,
  openReadingIx,
  readingAddresses,
  type ReadingKey,
  recordSampleIx,
  setComputeUnitLimitIx,
  setComputeUnitPriceIx,
} from "./programs.ts";
import type { PythSource } from "./pyth.ts";

export const LOOKBACK_SECS = 30;

export type SamplerConfig = {
  programId: Address;
  signer: TransactionSigner;
  chain: Chain;
  /** Every staked RPC a Sample goes to. Two in production, on different providers. */
  endpoints: Endpoint[];
  pyth: PythSource;
  /** Yields each new slot while the signal is live. */
  slots: (signal: AbortSignal) => AsyncIterable<number>;
  /** Wall clock, unix seconds. Only paces the loop; the program judges time by the chain clock. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Hard cap on lamports one Reading may spend in fees. Default 0.002 SOL. */
  feeCapLamports?: number;
  retainSampleLogs?: boolean;
  cuLimit?: number;
  baseFeeLamports?: number;
  log?: (event: SamplerEvent) => void;
};

export type SamplerEvent =
  | { type: "sent"; slot: number; ok: string[]; failed: { endpoint: string; error: string }[]; microLamportsPerCu: number }
  | { type: "skipped"; slot: number; why: string }
  | { type: "opened" }
  | { type: "finalized"; attempts: number }
  | { type: "closed" };

export type LookbackResult = {
  reading: ReadingAccount;
  slotsSeen: number;
  slotsSent: number;
  /** Slots where no endpoint accepted the transaction. */
  slotsLost: number;
  feesSpentLamports: number;
};

const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export class Sampler {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly cuLimit: number;
  private readonly baseFee: number;
  private readonly feeCap: number;
  private readonly log: (e: SamplerEvent) => void;
  private readonly c: SamplerConfig;
  constructor(c: SamplerConfig) {
    this.c = c;
    this.now = c.now ?? (() => Math.floor(Date.now() / 1000));
    this.sleep = c.sleep ?? defaultSleep;
    this.cuLimit = c.cuLimit ?? 60_000;
    this.baseFee = c.baseFeeLamports ?? 5_000;
    this.feeCap = c.feeCapLamports ?? 2_000_000;
    this.log = c.log ?? (() => {});
  }

  /** Opens the Reading if needed, samples through the lookback, finalizes and closes the log. */
  async runLookback(r: ReadingKey, signal: AbortSignal = new AbortController().signal): Promise<LookbackResult> {
    const addr = await readingAddresses(this.c.programId, r);
    await this.ensureOpen(r, addr.reading);
    await this.waitUntil(r.pinnedAt - LOOKBACK_SECS, signal);

    const governor = new FeeGovernor({
      capLamports: this.feeCap,
      cuLimit: this.cuLimit,
      baseFeeLamports: this.baseFee,
      expectedTxs: Math.ceil((LOOKBACK_SECS * 1000) / 400) + 4,
    });
    const venues = new VenueTracker(this.c.chain, r.mint);
    const stats = { slotsSeen: 0, slotsSent: 0, slotsLost: 0 };
    let blockhash = await this.c.chain.getLatestBlockhash();
    let blockhashAt = this.now();
    let fees: { at: number; p75: number } = { at: -Infinity, p75: 0 };

    const stop = new AbortController();
    const onAbort = () => stop.abort();
    signal.addEventListener("abort", onAbort);
    try {
      for await (const slot of this.c.slots(stop.signal)) {
        if (this.now() > r.pinnedAt) break;
        if (this.now() < r.pinnedAt - LOOKBACK_SECS) continue;
        stats.slotsSeen++;
        if (this.now() - blockhashAt > 15)
          try {
            blockhash = await this.c.chain.getLatestBlockhash();
            blockhashAt = this.now();
          } catch {
            /* the last blockhash is good for about a minute */
          }
        const venue = await venues.current();
        if (!venue) {
          this.log({ type: "skipped", slot, why: "curve complete and no pool yet" });
          continue;
        }
        if (this.now() - fees.at >= 2)
          fees = { at: this.now(), p75: await this.recentP75(r, addr.log, venue.writable).catch(() => fees.p75) };
        const fee = governor.next(fees.p75);
        const ix = await recordSampleIx({ ...r, programId: this.c.programId, crank: this.c.signer.address }, venue.address, venue.vaults);
        // A different compute limit each slot (at most 1.7% under the cap) keeps every transaction's bytes (and signature) unique,
        // or the cluster would drop the second one as already processed.
        const wire = await this.build([setComputeUnitLimitIx(this.cuLimit - (slot % 1024)), setComputeUnitPriceIx(fee.microLamportsPerCu), ix], blockhash);
        const res = await this.fanOut(wire);
        if (res.ok.length > 0) {
          governor.record(fee);
          stats.slotsSent++;
        } else stats.slotsLost++;
        this.log({ type: "sent", slot, ok: res.ok, failed: res.failed, microLamportsPerCu: fee.microLamportsPerCu });
      }
    } finally {
      stop.abort();
      signal.removeEventListener("abort", onAbort);
    }

    await this.finalize(r);
    const reading = await this.readReading(addr.reading);
    if (!this.c.retainSampleLogs) await this.closeLog(r, addr.reading);
    return { reading, ...stats, feesSpentLamports: governor.spentLamports };
  }

  private async recentP75(r: ReadingKey, log: Address, venue: Address[]): Promise<number> {
    return percentile75(await this.c.chain.getRecentFees([log, ...venue]));
  }

  private build(ixs: Instruction[], blockhash: Blockhash): Promise<string> {
    return buildWireTx(this.c.signer, ixs, blockhash);
  }

  /** The same bytes to every endpoint at once. One endpoint failing costs nothing as long as another accepts. */
  private async fanOut(wire: string) {
    const results = await Promise.allSettled(this.c.endpoints.map(e => e.send(wire)));
    const ok: string[] = [];
    const failed: { endpoint: string; error: string }[] = [];
    results.forEach((x, i) => {
      const name = this.c.endpoints[i].name;
      if (x.status === "fulfilled") ok.push(name);
      // Another endpoint got the same bytes in first: the transaction is in, which is all we want.
      else if (/already (been )?processed/i.test(String((x.reason as Error)?.message))) ok.push(name);
      else failed.push({ endpoint: name, error: String((x.reason as Error)?.message ?? x.reason).slice(0, 200) });
    });
    return { ok, failed };
  }

  private async sendAndConfirm(ixs: Instruction[], done: () => Promise<boolean>, tries = 40): Promise<void> {
    for (let i = 0; i < tries; i++) {
      const bh = await this.c.chain.getLatestBlockhash();
      const res = await this.fanOut(await this.build(ixs, bh));
      if (res.ok.length > 0) {
        for (let j = 0; j < 15; j++) {
          if (await done()) return;
          await this.sleep(300);
        }
      } else await this.sleep(500);
    }
    throw new Error("transaction never took effect");
  }

  private async ensureOpen(r: ReadingKey, reading: Address): Promise<void> {
    if (await this.c.chain.getAccountData(reading)) return;
    const ix = await openReadingIx({ ...r, programId: this.c.programId, crank: this.c.signer.address });
    await this.sendAndConfirm([ix], async () => (await this.c.chain.getAccountData(reading)) !== null);
    this.log({ type: "opened" });
  }

  private async readReading(reading: Address): Promise<ReadingAccount> {
    const d = await this.c.chain.getAccountData(reading);
    if (!d) throw new Error("Reading account is missing");
    return decodeReading(d);
  }

  private async waitUntil(unix: number, signal: AbortSignal) {
    while (this.now() < unix && !signal.aborted) await this.sleep(Math.min(1000, Math.max(50, (unix - this.now()) * 1000)));
  }

  /** The chain clock must reach the pinned time, and a Pyth price near it must exist. Retries until both hold. */
  private async finalize(r: ReadingKey): Promise<void> {
    const addr = await readingAddresses(this.c.programId, r);
    for (let attempts = 1; attempts <= 120; attempts++) {
      if ((await this.readReading(addr.reading)).finalized) return void this.log({ type: "finalized", attempts });
      try {
        if ((await this.c.chain.getClockUnix()) >= r.pinnedAt) {
          const pyth = await this.c.pyth.priceAccountAt(r.pinnedAt);
          const ix = await finalizeReadingIx({ ...r, programId: this.c.programId }, pyth);
          const bh = await this.c.chain.getLatestBlockhash();
          await this.fanOut(await this.build([ix], bh));
        }
      } catch {
        /* too early, or no Pyth price yet: look again */
      }
      await this.sleep(500);
    }
    throw new Error("could not finalize the Reading");
  }

  /** Refunds the Sample log's rent. Failing here only costs rent, never a Reading, so it does not throw. */
  private async closeLog(r: ReadingKey, reading: Address) {
    try {
      const ix = await closeSamplesIx({ ...r, programId: this.c.programId, crank: this.c.signer.address });
      await this.sendAndConfirm([ix], async () => decodeReading((await this.c.chain.getAccountData(reading))!).samplesClosed, 10);
      this.log({ type: "closed" });
    } catch {
      /* rent stays until the next sweep */
    }
  }
}

/** Which venue to point at: the bonding curve while it is live, the canonical pool once it exists. */
class VenueTracker {
  private pool?: { address: Address; vaults: [Address, Address] };
  private checkedAt = 0;
  private curveComplete = false;
  private readonly chain: Chain;
  private readonly mint: Address;
  constructor(chain: Chain, mint: Address) {
    this.chain = chain;
    this.mint = mint;
  }

  async current(): Promise<{ address: Address; vaults?: Address[]; writable: Address[] } | null> {
    const curve = await curveAddress(this.mint);
    const t = Date.now();
    if (!this.curveComplete && t - this.checkedAt > 1500) {
      this.checkedAt = t;
      const d = await this.chain.getAccountData(curve);
      this.curveComplete = d ? curveIsComplete(d) : true;
    }
    if (!this.curveComplete) return { address: curve, writable: [] };
    if (!this.pool) {
      const p = await canonicalPoolAddress(this.mint);
      const d = await this.chain.getAccountData(p);
      if (!d) return null; // the graduation gap: nothing to record
      this.pool = { address: p, vaults: poolVaults(d) };
    }
    return { address: this.pool.address, vaults: this.pool.vaults, writable: [] };
  }
}

export { decodeSampleLog };
