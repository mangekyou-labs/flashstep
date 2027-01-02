/**
 * The Crank's Market keeper, phase 1: makes Predict markets for Up or down, seeds them when the
 * start lookback closes, and reports each result from the two Readings. The resolver key is
 * `market.authority`, so it is the one key Traders have to trust. It is new each game day and
 * held in Keychain. Phase 2 (the forked program) removes it: that program settles from Readings itself.
 */
import {
  createAtaIdempotentIx,
  decodeMarket,
  decideUpOrDown,
  decideAboveCap,
  depositLiquidityIx,
  aboveCapEligibility,
  aboveCapName,
  type CoinFacts,
  MAX_ABOVE_CAP_SECS,
  MIN_MARKET_SECS,
  LOOKBACK_SECS,
  marketPda,
  planPair,
  quoteUsdc,
  solUsdMicroFromPyth,
  thresholdLamports,
  varPerSec,
  initializeMarketIx,
  type Outcome,
  planUpOrDown,
  PROTOCOL_DAO,
  resolveMarketIx,
  setComputeUnitLimitIx,
  tokenAta,
  tokenTransferIx,
  upOrDownName,
  winningSideFor,
} from "@flashstep/predict-client";
import type { Address, Instruction } from "@solana/kit";
import { decodeReading } from "./accounts.ts";
import { readingAddresses } from "./programs.ts";

/** Phase 1 seeds each market with $50 of Demo USDC at 50¢. */
export const SEED_AMOUNT = 50_000_000n;
export const SEED_PRICE_BPS = 5000;

export type KeeperChain = {
  getAccountData(a: Address): Promise<Uint8Array | null>;
  /** The cluster's own unix time: Predict checks its Clock, not ours. */
  getClockUnix(): Promise<number>;
};

export type KeeperConfig = {
  resolver: { address: Address };
  readingsProgram: Address;
  /** The Demo USDC every market opens and seeds in. Required: there is no default, so a missing setting cannot trade the wrong mint. */
  collateralMint: Address;
  /** Predict's cluster (devnet): the market, the clock, and where transactions land. */
  chain: KeeperChain;
  /** Where the Readings are read. The Readings program is on mainnet in both phases; defaults to `chain`. */
  readingsChain?: Pick<KeeperChain, "getAccountData">;
  /** Signs with the resolver key, sends and waits for the transaction to land. */
  send(ixs: Instruction[], proof?: { action: "create" | "seed" } | { action: "settle"; winner: 1 | 2 }): Promise<void>;
  requireFinalizedReport?: boolean;
  /** Splits: where YES holders are read, and where the snapshot is kept and published. Absent = a Split just resolves No. */
  topUp?: TopUpConfig;
  recordSplit?: (market: Address) => Promise<void>;
  /** False while the Crank heartbeat is stale ("Crank delayed"): no new market opens then. */
  canOpenMarkets?: () => Promise<boolean>;
  log(e: Record<string, unknown>): void;
};

export type Holder = { owner: Address; amount: bigint };
export type TopUpConfig = {
  /** Every YES token account's owner and balance as of now (a slot no earlier than the resolve). */
  yesHolders(yesMint: Address, minSlot: number): Promise<{ slot: number; holders: Holder[] }>;
  getSlot(): Promise<number>;
  /** Stages and submits durable, replayable batches. Throws `TopUpShort`, with nothing staged, if `source` holds less than `amount`. */
  payout?(market: Address, batch: number, ixs: Instruction[], funds: { source: Address; amount: bigint }): Promise<string>;
  store: TopUpStore;
  /** Holders paid per transaction (each also gets a token account made): default 6. */
  batchSize?: number;
  /** Owners whose YES is not a Trader's, besides the market itself (the pool). */
  excludeOwners?: Address[];
};
/** The published top-up: who held YES at `slot`, what each is owed and whether it has been sent. `slot` is null until taken. Shares and amounts are in base units (6 decimals). */
export type TopUpSnapshot = {
  market: Address;
  why: "tie" | "thin";
  slot: number | null;
  yesMint: Address | null;
  holders: { owner: Address; shares: bigint; paid: bigint; done: boolean; signature?: string }[];
  batchSize?: number;
};
/** The resolver's wallet cannot cover the next batch. Nothing was signed, so it goes through once the wallet is funded. */
export class TopUpShort extends Error {
  readonly market: Address;
  readonly needed: bigint;
  constructor(market: Address, needed: bigint, held: bigint) {
    super(`Split top-up on ${market} needs ${usdc(needed)} Demo USDC and the resolver holds ${usdc(held)}`);
    this.market = market;
    this.needed = needed;
  }
}
const usdc = (units: bigint) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, "0")}`;
export type TopUpStore = {
  load(market: Address): Promise<TopUpSnapshot | null>;
  capture?(snapshot: TopUpSnapshot): Promise<TopUpSnapshot>;
  save(snapshot: TopUpSnapshot): Promise<void>;
};
export function memoryTopUpStore(): TopUpStore {
  const m = new Map<string, TopUpSnapshot>();
  return { load: async a => m.get(a) ?? null, save: async s => void m.set(s.market, structuredClone(s)) };
}
/** 0.5 Demo USDC a share. Shares and Demo USDC both have 6 decimals, so it is half the shares, rounded down. The Check uses `game-day-math`'s `topup_units`, which does the same. */
export const topUpUnits = (sharesUnits: bigint) => sharesUnits / 2n;

/** An opening Reading finalized later than this after its pin opens no trading: the opening price would be old news. */
export const MAX_OPENING_DELAY_SECS = 120;
const openedLate = (r: { pinnedAt: number; finalizedAt: number }) => r.finalizedAt > r.pinnedAt + MAX_OPENING_DELAY_SECS;

export type SeedResult = { seeded: true } | { seeded: false; reason: "lookback-open" | "reading-pending" | "early-seed" | "thin-start" | "late-start" | "cutoff" };

export class MarketKeeper {
  readonly #c: KeeperConfig;
  readonly #mint: Address;

  constructor(c: KeeperConfig) {
    this.#c = c;
    this.#mint = c.collateralMint;
  }

  /**
   * Creates the market at least 300 s before its Cutoff, empty. The authority's and DAO's token
   * accounts are made in the same transaction because every swap pays its fee into them.
   * `rehearsal`: a synthetic Streamer's market, which says so in its name on chain.
   */
  async createUpOrDown(a: { marketId: bigint; coin: string; startPinnedAt: number; windowMin: number; rehearsal?: boolean }) {
    if (this.#c.canOpenMarkets && !(await this.#c.canOpenMarkets())) throw new Error("Crank delayed: no new markets open while the heartbeat is stale");
    const now = await this.#c.chain.getClockUnix();
    const plan = planUpOrDown({ now, startPinnedAt: a.startPinnedAt, windowMin: a.windowMin });
    const market = await this.#create({ marketId: a.marketId, endTs: plan.endTs, name: upOrDownName(a), initialPriceBps: SEED_PRICE_BPS });
    this.#c.log({ event: "market-created", market, endTs: plan.endTs, authority: this.#c.resolver.address });
    return { market, ...plan };
  }

  async #create(a: { marketId: bigint; endTs: number; name: string; initialPriceBps: number }): Promise<Address> {
    const me = this.#c.resolver.address;
    const init = await initializeMarketIx({ authority: me, marketId: a.marketId, endTs: a.endTs, name: a.name, initialPriceBps: a.initialPriceBps, collateralMint: this.#mint });
    await this.#c.send([await createAtaIdempotentIx(me, me, this.#mint), await createAtaIdempotentIx(me, PROTOCOL_DAO, this.#mint), init], { action: "create" });
    return init.accounts![1].address;
  }

  /**
   * Deposits the seed once the start lookback has closed. Swaps fail while the pool is empty, and
   * anyone may deposit, so a stranger can seed first: that is noticed and left alone (and disclosed).
   */
  async seed(a: { market: Address; startPinnedAt: number; readingKey?: Address }): Promise<SeedResult> {
    const now = await this.#c.chain.getClockUnix();
    if (now < a.startPinnedAt) return { seeded: false, reason: "lookback-open" };
    const data = await this.#c.chain.getAccountData(a.market);
    if (!data) throw new Error("market account not found");
    const market = decodeMarket(data);
    if (now >= market.endTs) return { seeded: false, reason: "cutoff" };
    if (market.lZero > 0n) {
      this.#c.log({ event: "early-seed", market: a.market });
      return { seeded: false, reason: "early-seed" };
    }
    const { reading } = await readingAddresses(this.#c.readingsProgram, { market: a.readingKey ?? a.market, pinnedAt: a.startPinnedAt });
    const r = await (this.#c.readingsChain ?? this.#c.chain).getAccountData(reading);
    const opening = r && decodeReading(r);
    if (!opening?.finalized) return { seeded: false, reason: "reading-pending" };
    if (opening.thin) return { seeded: false, reason: "thin-start" };
    if (openedLate(opening)) return { seeded: false, reason: "late-start" };
    // the seed's Newton solver costs more than the 200k default (the first deposit is the dearest)
    await this.#c.send([setComputeUnitLimitIx(1_400_000), await depositLiquidityIx({ signer: this.#c.resolver.address, market: a.market, amount: SEED_AMOUNT, collateralMint: this.#mint })], { action: "seed" });
    this.#c.log({ event: "seeded", market: a.market });
    return { seeded: true };
  }

  /** Where a scheduled market stands, for a keeper pass that may run on either host. */
  async marketState(market: Address): Promise<"missing" | "open" | "resolved"> {
    const d = await this.#c.chain.getAccountData(market);
    if (!d) return "missing";
    return decodeMarket(d).resolved ? "resolved" : "open";
  }

  /** Sends the resolve. The other host may have sent the same one first (both hold the day's resolver key): Predict rejects the second, which is fine. */
  async #report(market: Address, outcome: Outcome) {
    if (outcome.outcome === "split") await this.#c.recordSplit?.(market);
    try {
      const side = winningSideFor(outcome);
      await this.#c.send([await resolveMarketIx({ signer: this.#c.resolver.address, market, side })], {
        action: "settle", winner: side === "Yes" ? 1 : 2,
      });
    } catch (e) {
      if (this.#c.requireFinalizedReport) throw e;
      const again = await this.#c.chain.getAccountData(market);
      if (!again || !decodeMarket(again).resolved) throw e;
      this.#c.log({ event: "duplicate-resolve", market });
      return;
    }
    this.#c.log({ event: "resolved", market, outcome });
  }

  async #settle(market: Address, outcome: Outcome) {
    const topUp = this.#c.topUp;
    if (outcome.outcome === "split" && topUp && !(await topUp.store.load(market))) {
      await topUp.store.save({ market, why: outcome.why, slot: null, yesMint: null, holders: [] });
    }
    await this.#report(market, outcome);
    if (outcome.outcome === "split") await this.#topUp(market, outcome.why);
  }

  /**
   * A Split resolves No on Predict, so YES holders are made whole here: snapshot them at a slot no
   * earlier than the resolve (the pool's own YES left out), then send 0.5 Demo USDC a share in batches,
   * creating token accounts as needed. The snapshot is saved before anything is sent and each batch
   * is marked done, so a rerun on either host resumes and never pays twice.
   */
  async #topUp(market: Address, why: "tie" | "thin") {
    const t = this.#c.topUp;
    if (!t) return;
    let snap = await t.store.load(market);
    if (!snap) snap = { market, why, slot: null, yesMint: null, holders: [] };
    if (snap.slot === null) {
      const data = await this.#c.chain.getAccountData(market);
      if (!data) throw new Error("market account not found");
      const yesMint = decodeMarket(data).yesMint;
      const { slot, holders: accounts } = await t.yesHolders(yesMint, await t.getSlot());
      const skip = new Set<string>([market, ...(t.excludeOwners ?? [])]);
      const total = new Map<string, bigint>();
      for (const h of accounts) if (!skip.has(h.owner) && h.amount > 0n) total.set(h.owner, (total.get(h.owner) ?? 0n) + h.amount);
      const holders = [...total].sort(([a], [b]) => a.localeCompare(b)).map(([owner, shares]) => {
        const paid = topUpUnits(shares);
        return { owner: owner as Address, shares, paid, done: paid === 0n };
      });
      snap = { market, why: snap.why, slot, yesMint, holders, batchSize: t.batchSize ?? 6 };
      if (t.store.capture) snap = await t.store.capture(snap);
      await t.store.save(snap);
      this.#c.log({ event: "topup-snapshot", market, slot: snap.slot, holders: snap.holders.length });
    }
    const payouts = snap.holders.filter(h => h.paid > 0n);
    if (t.payout && snap.batchSize === undefined && payouts.some(h => !h.done)) {
      throw new Error("An existing Split has an unjournaled payout. Reconcile it on-chain before resuming.");
    }
    const source = await tokenAta(this.#c.resolver.address, this.#mint);
    const size = snap.batchSize ?? t.batchSize ?? 6;
    for (let i = 0; i < payouts.length; i += size) {
      const batch = payouts.slice(i, i + size);
      if (batch.every(h => h.done)) continue;
      const ixs: Instruction[] = [];
      for (const h of batch) {
        ixs.push(await createAtaIdempotentIx(this.#c.resolver.address, h.owner, this.#mint));
        ixs.push(tokenTransferIx({ source, destination: await tokenAta(h.owner, this.#mint), owner: this.#c.resolver.address, amount: h.paid }));
      }
      const signature = t.payout ? await t.payout(market, i / size, ixs, { source, amount: batch.reduce((sum, h) => sum + h.paid, 0n) }) : await this.#c.send(ixs);
      for (const h of batch) {
        h.done = true;
        if (signature) h.signature = signature;
      }
      await t.store.save(snap);
    }
    this.#c.log({ event: "topup-done", market, holders: snap.holders.length });
  }

  /** Finishes a Split top-up that was cut short (a crash or an RPC error). Does nothing if there is none. */
  async resumeTopUp(market: Address): Promise<void> {
    const snap = await this.#c.topUp?.store.load(market);
    if (snap) await this.#topUp(market, snap.why);
  }

  async #resolvable(marketAddr: Address) {
    const bytes = await this.#c.chain.getAccountData(marketAddr);
    if (!bytes) throw new Error("market account not found");
    const m = decodeMarket(bytes);
    if (m.authority !== this.#c.resolver.address) throw new Error("this resolver key is not the market's authority");
    if (m.resolved) throw new Error("market is already resolved");
    if ((await this.#c.chain.getClockUnix()) < m.endTs) throw new Error("the Cutoff has not passed");
  }

  async #readReading(readingKey: Address, pinnedAt: number) {
    const { reading } = await readingAddresses(this.#c.readingsProgram, { market: readingKey, pinnedAt });
    const d = await (this.#c.readingsChain ?? this.#c.chain).getAccountData(reading);
    if (!d) throw new Error(`no Reading at ${pinnedAt}`);
    return decodeReading(d);
  }

  /** Reads both Readings and reports the result. Needs the end Reading finalized, so it cannot run early. */
  async resolve(a: { market: Address; startPinnedAt: number; endPinnedAt: number }): Promise<Outcome> {
    await this.#resolvable(a.market);
    const outcome = decideUpOrDown(await this.#readReading(a.market, a.startPinnedAt), await this.#readReading(a.market, a.endPinnedAt));
    await this.#settle(a.market, outcome);
    return outcome;
  }

  /**
   * Opens Above a market cap as a mirrored pair (-20% with +20%, -50% with 2x) from an opening Reading
   * the Sampler has already finalized under the pair's `readingKey` (the low market's address, which is
   * known before the market exists). The opening Reading fixes both thresholds, the seeds and the Liquidity
   * cap. If either side can't be offered, neither is and nothing is sent. The Liquidity cap is advisory
   * in phase 1: the seed is the $50 floor, which every offered side's cap clears.
   */
  async openAbovePair(a: {
    coin: string;
    marketIds: { low: bigint; high: bigint };
    openingPinnedAt: number;
    /** Opening Reading's pin to the Cutoff: at most 2 hours. */
    durationSecs: number;
    /** Either side of the pair: 8000 or 12000 (-20%/+20%), 5000 or 20000 (-50%/2x). */
    menuBps: number;
    /** Q: the venue's quote reserve in lamports at the opening Reading. */
    quoteLamports: bigint;
    /** The coin's own pool price over the last hour, `[unix s, price]`, for its realised volatility. */
    priceHistory: [number, number][];
    coinFacts: Pick<CoinFacts, "isMayhem" | "currentBuyPath">;
  }): Promise<OpenPairResult> {
    if (a.durationSecs > MAX_ABOVE_CAP_SECS) throw new Error("Above a market cap ends at most 2 hours out");
    const now = await this.#c.chain.getClockUnix();
    const endTs = a.openingPinnedAt + a.durationSecs;
    if (!(endTs > now + MIN_MARKET_SECS)) throw new Error(`Predict needs a market created more than ${MIN_MARKET_SECS} s before its Cutoff`);
    const lowAddr = await marketPda(a.marketIds.low);
    const opening = await this.#readReading(lowAddr, a.openingPinnedAt);
    if (!opening.finalized) throw new Error("the opening Reading is not finalized yet");
    const no = (reason: OpenRefusal["reason"], message: string): OpenRefusal => {
      this.#c.log({ event: "above-cap-not-offered", coin: a.coin, reason, message });
      return { offered: false, reason, message };
    };
    const elig = aboveCapEligibility({ ...a.coinFacts, mintAuthorityRevoked: opening.marketCapLamports !== null });
    if (!elig.ok) return no("no-template", `No market cap Template: ${elig.why}`);
    if (opening.thin) return no("thin-opening", "The opening Reading is thin");
    if (openedLate(opening)) return no("late-opening", "The opening Reading came too late");
    const solUsd = solUsdMicroFromPyth(opening.pythPrice, opening.pythExponent);
    if (solUsd <= 0n) return no("thin-opening", "No SOL price posted with the opening Reading");
    const vps = varPerSec(a.priceHistory);
    if (vps === null || vps === 0) return no("seed-out-of-range", "No usable volatility in the last hour");
    const capNowUsd = Number((opening.marketCapLamports! * solUsd) / 1_000_000_000n) / 1_000_000;
    const plan = planPair({ capNowUsd, varPerSec: vps, timeLeftSecs: endTs - a.openingPinnedAt, quoteUsdc: quoteUsdc(a.quoteLamports, solUsd) }, a.menuBps);
    if (typeof plan === "string") {
      if (plan === "NotEnoughLiquidity") return no("not-enough-liquidity", "Not enough liquidity");
      if (plan === "NoMirror") return no("no-template", "That threshold has no mirror, so it is not offered");
      return no("seed-out-of-range", "A seed falls outside 10¢ to 90¢, so the pair is not offered");
    }
    const sides: { id: bigint; side: typeof plan.low }[] = [
      { id: a.marketIds.low, side: plan.low },
      { id: a.marketIds.high, side: plan.high },
    ];
    const out: OpenedSide[] = [];
    for (const { id, side } of sides) {
      const created = await this.#create({ marketId: id, endTs, name: aboveCapName(a.coin, side.thresholdUsd, endTs), initialPriceBps: side.seedBps });
      out.push({ market: created, thresholdLamports: thresholdLamports(side.thresholdUsd, solUsd), thresholdUsd: side.thresholdUsd, seedBps: side.seedBps, capUsdc: side.capUsdc });
    }
    for (const s of out) await this.seed({ market: s.market, readingKey: lowAddr, startPinnedAt: a.openingPinnedAt });
    return { offered: true, readingKey: lowAddr, endTs, endPinnedAt: endTs + LOOKBACK_SECS, low: out[0], high: out[1] };
  }

  /** Reports one side of an Above a market cap pair from the end Reading under the pair's `readingKey`. */
  async resolveAboveCap(a: { market: Address; readingKey: Address; thresholdLamports: bigint; endPinnedAt: number }): Promise<Outcome> {
    await this.#resolvable(a.market);
    const outcome = decideAboveCap(a.thresholdLamports, await this.#readReading(a.readingKey, a.endPinnedAt));
    await this.#settle(a.market, outcome);
    return outcome;
  }
}

export type OpenedSide = { market: Address; thresholdLamports: bigint; thresholdUsd: number; seedBps: number; capUsdc: number };
export type OpenRefusal = { offered: false; reason: "no-template" | "thin-opening" | "late-opening" | "seed-out-of-range" | "not-enough-liquidity"; message: string };
export type OpenPairResult = OpenRefusal | { offered: true; readingKey: Address; endTs: number; endPinnedAt: number; low: OpenedSide; high: OpenedSide };
