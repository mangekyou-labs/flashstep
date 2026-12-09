/**
 * The Crank's Market keeper, phase 1: makes Predict markets for Up or down, seeds them when the
 * start lookback closes, and reports each result from the two Readings. The resolver key is
 * `market.authority`, so it is the one key Traders have to trust. It is new each game day and
 * held in Keychain. Phase 2 (the forked program) removes it: that program settles from Readings itself.
 */
import {
  createAtaIdempotentIx,
  decodeMarket,
  DEVNET_MUSDC,
  decideUpOrDown,
  depositLiquidityIx,
  initializeMarketIx,
  type Outcome,
  planUpOrDown,
  PROTOCOL_DAO,
  resolveMarketIx,
  setComputeUnitLimitIx,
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
  collateralMint?: Address;
  /** Predict's cluster (devnet): the market, the clock, and where transactions land. */
  chain: KeeperChain;
  /** Where the Readings are read. The Readings program is on mainnet in both phases; defaults to `chain`. */
  readingsChain?: Pick<KeeperChain, "getAccountData">;
  /** Signs with the resolver key, sends and waits for the transaction to land. */
  send(ixs: Instruction[]): Promise<void>;
  /** False while the Crank heartbeat is stale ("Crank delayed"): no new market opens then. */
  canOpenMarkets?: () => Promise<boolean>;
  log(e: Record<string, unknown>): void;
};

export type SeedResult = { seeded: true } | { seeded: false; reason: "lookback-open" | "early-seed" | "thin-start" };

export class MarketKeeper {
  readonly #c: KeeperConfig;
  readonly #mint: Address;

  constructor(c: KeeperConfig) {
    this.#c = c;
    this.#mint = c.collateralMint ?? DEVNET_MUSDC;
  }

  /**
   * Creates the market at least 300 s before its Cutoff, empty. The authority's and DAO's token
   * accounts are made in the same transaction because every swap pays its fee into them.
   */
  async createUpOrDown(a: { marketId: bigint; coin: string; startPinnedAt: number; windowMin: number }) {
    if (this.#c.canOpenMarkets && !(await this.#c.canOpenMarkets())) throw new Error("Crank delayed: no new markets open while the heartbeat is stale");
    const now = await this.#c.chain.getClockUnix();
    const plan = planUpOrDown({ now, startPinnedAt: a.startPinnedAt, windowMin: a.windowMin });
    const me = this.#c.resolver.address;
    const init = await initializeMarketIx({
      authority: me,
      marketId: a.marketId,
      endTs: plan.endTs,
      name: `${a.coin} Up in ${a.windowMin} min`,
      initialPriceBps: SEED_PRICE_BPS,
      collateralMint: this.#mint,
    });
    await this.#c.send([await createAtaIdempotentIx(me, me, this.#mint), await createAtaIdempotentIx(me, PROTOCOL_DAO, this.#mint), init]);
    const market = init.accounts![1].address;
    this.#c.log({ event: "market-created", market, endTs: plan.endTs, authority: me });
    return { market, ...plan };
  }

  /**
   * Deposits the seed once the start lookback has closed. Swaps fail while the pool is empty, and
   * anyone may deposit, so a stranger can seed first: that is noticed and left alone (and disclosed).
   */
  async seed(a: { market: Address; startPinnedAt: number }): Promise<SeedResult> {
    if ((await this.#c.chain.getClockUnix()) < a.startPinnedAt) return { seeded: false, reason: "lookback-open" };
    const data = await this.#c.chain.getAccountData(a.market);
    if (!data) throw new Error("market account not found");
    if (decodeMarket(data).lZero > 0n) {
      this.#c.log({ event: "early-seed", market: a.market });
      return { seeded: false, reason: "early-seed" };
    }
    const { reading } = await readingAddresses(this.#c.readingsProgram, { market: a.market, pinnedAt: a.startPinnedAt });
    const r = await (this.#c.readingsChain ?? this.#c.chain).getAccountData(reading);
    if (r && decodeReading(r).finalized && decodeReading(r).thin) return { seeded: false, reason: "thin-start" };
    // the seed's Newton solver costs more than the 200k default (the first deposit is the dearest)
    await this.#c.send([setComputeUnitLimitIx(1_400_000), await depositLiquidityIx({ signer: this.#c.resolver.address, market: a.market, amount: SEED_AMOUNT, collateralMint: this.#mint })]);
    this.#c.log({ event: "seeded", market: a.market });
    return { seeded: true };
  }

  /** Where a scheduled market stands, for a keeper pass that may run on either host. */
  async marketState(market: Address): Promise<"missing" | "open" | "resolved"> {
    const d = await this.#c.chain.getAccountData(market);
    if (!d) return "missing";
    return decodeMarket(d).resolved ? "resolved" : "open";
  }

  /** Reads both Readings and reports the result. Needs the end Reading finalized, so it cannot run early. */
  async resolve(a: { market: Address; startPinnedAt: number; endPinnedAt: number }): Promise<Outcome> {
    const bytes = await this.#c.chain.getAccountData(a.market);
    if (!bytes) throw new Error("market account not found");
    const m = decodeMarket(bytes);
    if (m.authority !== this.#c.resolver.address) throw new Error("this resolver key is not the market's authority");
    if (m.resolved) throw new Error("market is already resolved");
    if ((await this.#c.chain.getClockUnix()) < m.endTs) throw new Error("the Cutoff has not passed");
    const read = async (pinnedAt: number) => {
      const { reading } = await readingAddresses(this.#c.readingsProgram, { market: a.market, pinnedAt });
      const d = await (this.#c.readingsChain ?? this.#c.chain).getAccountData(reading);
      if (!d) throw new Error(`no Reading at ${pinnedAt}`);
      return decodeReading(d);
    };
    const outcome = decideUpOrDown(await read(a.startPinnedAt), await read(a.endPinnedAt));
    try {
      await this.#c.send([await resolveMarketIx({ signer: this.#c.resolver.address, market: a.market, side: winningSideFor(outcome) })]);
    } catch (e) {
      // The other host may have sent the same resolve first (both hold the day's resolver key). Predict rejects the second one; that is fine.
      const again = await this.#c.chain.getAccountData(a.market);
      if (!again || !decodeMarket(again).resolved) throw e;
      this.#c.log({ event: "duplicate-resolve", market: a.market });
      return outcome;
    }
    this.#c.log({ event: "resolved", market: a.market, outcome });
    return outcome;
  }
}
