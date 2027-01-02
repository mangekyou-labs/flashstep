/**
 * The Sampler role: for one scheduled lookback, send a Sample every slot as a v0 transaction to
 * every staked RPC, then finalize the Reading and close its Sample log.
 *
 * Every Sample is read on chain at the slot it lands in, so a transaction that lands late is
 * recorded with that later slot and that slot's price. The Sampler never carries a price.
 */
import { type Address, generateKeyPairSigner, type Instruction, type TransactionSigner } from "@solana/kit";
import { curveIsComplete, decodeReading, decodeSampleLog, poolVaults, type ReadingAccount } from "./accounts.ts";
import { type Blockhash, buildWireTx } from "./tx.ts";
import type { Chain, Endpoint } from "./chain.ts";
import { FeeGovernor, percentile75 } from "./fees.ts";
import {
  canonicalPoolAddress,
  closeEncodedVaaIx,
  closeSamplesIx,
  curveAddress,
  finalizeReadingIx,
  ENCODED_VAA_HEADER,
  openReadingIx,
  postPriceIx,
  readingAddresses,
  type ReadingKey,
  reclaimPriceRentIx,
  recordSampleIx,
  setComputeUnitLimitIx,
  setComputeUnitPriceIx,
  verifyVaaIxs,
} from "./programs.ts";
import { PYTH_MAX_SKEW_SECS, type PythSource } from "./pyth.ts";
import type { PythHistory, SignedUpdate } from "./pyth-history.ts";

export const LOOKBACK_SECS = 30;

export type SamplerConfig = {
  programId: Address;
  signer: TransactionSigner;
  chain: Chain;
  /** Every staked RPC a Sample goes to. Two in production, on different providers. */
  endpoints: Endpoint[];
  pyth: PythSource;
  /** Signed prices from the past, for a Reading whose sponsored price has moved on. Without it such a Reading is never finalized. */
  history?: PythHistory;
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
  /** The sponsored price no longer counts, so a signed one from around the pin is being posted. */
  | { type: "late"; publishTime: number }
  /** Finalizing late did not work this time. It is tried again. */
  | { type: "late-failed"; attempts: number; error: string }
  | { type: "closed" };

export type LookbackResult = {
  reading: ReadingAccount;
  slotsSeen: number;
  slotsSent: number;
  /** Slots where no endpoint accepted the transaction. */
  slotsLost: number;
  feesSpentLamports: number;
};

/**
 * How long a host waits before it runs a failed lookback again. Until the pin, a minute: Samples can still be taken.
 * After it nothing is urgent and each run can cost fees (a key that is not on the allowlist, say), so longer each time.
 */
export const lookbackRetryMs = (failures: number, now: number, pinnedAt: number) =>
  now <= pinnedAt ? 60_000 : Math.min(3_600_000, 60_000 * 2 ** Math.min(failures - 1, 6));

/** After this many tries to finalize half a second apart, something is wrong: each may cost a fee, so slow down. */
const FAST_FINALIZE_TRIES = 120;

const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** An RPC's URL can hold its key, and this error goes to logs and Telegram. */
const withoutUrls = (s: string) => s.replace(/\bhttps?:\/\/\S+/gi, "<url>");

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
    this.now = c.now ?? (() => Date.now() / 1000);
    this.sleep = c.sleep ?? defaultSleep;
    this.cuLimit = c.cuLimit ?? 60_000;
    this.baseFee = c.baseFeeLamports ?? 5_000;
    this.feeCap = c.feeCapLamports ?? 2_000_000;
    this.log = c.log ?? (() => {});
  }

  /** Opens the Reading if needed, samples through the lookback, finalizes and closes the log. */
  async runLookback(r: ReadingKey, signal: AbortSignal = new AbortController().signal): Promise<LookbackResult> {
    const addr = await readingAddresses(this.c.programId, r);
    signal.throwIfAborted();
    await this.ensureOpen(r, addr.reading);
    await this.waitUntil(r.pinnedAt - LOOKBACK_SECS, signal);

    signal.throwIfAborted();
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
    signal.throwIfAborted();
    signal.addEventListener("abort", onAbort);
    try {
      for await (const slot of this.c.slots(stop.signal)) {
        if (Math.floor(this.now()) > r.pinnedAt) break;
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
        signal.throwIfAborted();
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

    await this.finalize(r, signal);
    const reading = await this.readReading(addr.reading);
    if (!this.c.retainSampleLogs) await this.closeLog(r, addr.reading, reading.openedBy);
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
          if (await done().catch(() => false)) return; // a failed read says nothing about the transaction just sent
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
    // Preserve subsecond precision so a cold boot cannot shift the first slot by a full second.
    while (this.now() < unix && !signal.aborted) await this.sleep(Math.min(1000, Math.max(1, Math.ceil((unix - this.now()) * 1000))));
  }

  /**
   * The chain clock must reach the pinned time, and a Pyth price near it must exist. The sponsored feed is
   * tried first. Once its price can no longer count (the Crank was down at the pin), a signed price from
   * around the pin is posted instead, however late it is. Two hosts may race: the program takes one.
   */
  private async finalize(r: ReadingKey, signal: AbortSignal): Promise<void> {
    const { reading } = await readingAddresses(this.c.programId, r);
    let update: SignedUpdate | null = null;
    const tried = new Set<string>();
    let lateTries = 0;
    for (let attempts = 1; !signal.aborted; attempts++) {
      let late = false;
      try {
        if ((await this.readReading(reading)).finalized) return void this.log({ type: "finalized", attempts });
        const clock = await this.c.chain.getClockUnix();
        late = clock > r.pinnedAt + PYTH_MAX_SKEW_SECS;
        if (clock >= r.pinnedAt) {
          const pyth = await this.c.pyth.priceAccountAt(r.pinnedAt);
          const ix = await finalizeReadingIx({ ...r, programId: this.c.programId }, pyth);
          const bh = await this.c.chain.getLatestBlockhash();
          await this.fanOut(await this.build([ix], bh));
        }
      } catch {
        /* too early, or no Pyth price there: look again, or go back for one */
        if (late) {
          if (!this.c.history) throw new Error("could not finalize the Reading: the sponsored price has moved on");
          lateTries++;
          try {
            update ??= await this.c.history.updateNear(r.pinnedAt, tried);
            if (!update) throw new Error("no signed SOL/USD update found near the pin");
            this.log({ type: "late", publishTime: update.publishTime });
            await this.finalizeWith(r, reading, update);
            continue;
          } catch (e) {
            update = null;
            this.log({ type: "late-failed", attempts: lateTries, error: withoutUrls(String((e as Error)?.message ?? e)).slice(0, 200) });
            await this.sleep(Math.min(300_000, 15_000 * 2 ** Math.min(lateTries - 1, 5)));
            continue;
          }
        }
      }
      await this.sleep(attempts < FAST_FINALIZE_TRIES ? 500 : 15_000);
    }
    throw new Error("stopped before the Reading was finalized");
  }

  /** Posts the signed price, finalizes against it and closes both accounts. Costs fees only: all the rent comes back. */
  private async finalizeWith(r: ReadingKey, reading: Address, update: SignedUpdate): Promise<void> {
    const payer = this.c.signer.address;
    const [encodedVaa, priceUpdate] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
    const finalized = async () => (await this.readReading(reading)).finalized;
    const vaaVerified = async () => (await this.c.chain.getAccountData(encodedVaa.address))?.[8] === 2;
    try {
      const rentLamports = await this.c.chain.getRent(ENCODED_VAA_HEADER + update.vaa.length);
      await this.sendAndConfirm(
        [setComputeUnitLimitIx(400_000), ...verifyVaaIxs({ payer, encodedVaa, vaa: update.vaa, guardianSet: update.guardianSet, rentLamports })],
        async () => (await vaaVerified()) || (await finalized()),
        5,
      );
      if (await finalized()) return;
      await this.sendAndConfirm(
        [
          setComputeUnitLimitIx(400_000),
          await postPriceIx({ payer, encodedVaa: encodedVaa.address, priceUpdate, postParams: update.postParams }),
          await finalizeReadingIx({ ...r, programId: this.c.programId }, priceUpdate.address),
          reclaimPriceRentIx(payer, priceUpdate.address),
          closeEncodedVaaIx(payer, encodedVaa.address),
        ],
        finalized,
        5,
      );
    } finally {
      await this.closeVaa(encodedVaa.address);
    }
  }

  /** Only finds something when finalizing failed or the other host was first. Failing here only costs rent. */
  private async closeVaa(encodedVaa: Address) {
    const gone = async () => (await this.c.chain.getAccountData(encodedVaa)) === null;
    for (let i = 0; i < 5; i++) {
      try {
        if (!(await gone())) await this.sendAndConfirm([closeEncodedVaaIx(this.c.signer.address, encodedVaa)], gone, 3);
        return;
      } catch {
        await this.sleep(1000 * 2 ** i); // after the last try the rent stays there
      }
    }
  }

  /** Refunds the Sample log's rent. Failing here only costs rent, never a Reading, so it does not throw. */
  private async closeLog(r: ReadingKey, reading: Address, opener: Address) {
    try {
      const ix = await closeSamplesIx({ ...r, programId: this.c.programId, crank: this.c.signer.address, opener });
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
