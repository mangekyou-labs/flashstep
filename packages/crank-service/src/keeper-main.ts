/**
 * The Crank service, Market keeper role (phase 1, Predict on devnet). Config is all environment:
 *   CRANK_SIGNER             Keychain backend config (JSON) for the RESOLVER key: it becomes market.authority. New each game day.
 *   KEEPER_PREDICT_RPC       a devnet RPC (reads, clock, and where the keeper's transactions land)
 *   KEEPER_READINGS_RPC      a mainnet RPC: the Readings program is on mainnet
 *   CRANK_PROGRAM_ID         the Readings program id
 *   PREDICT_COLLATERAL_MINT  the Demo USDC mint markets open and seed in (required, no default): 8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A for the pm-amm.xyz faucet
 *   KEEPER_SCHEDULE          path to a JSON list [{ "marketId": "1", "coin": "$BONK", "startPinnedAt": 1800000000, "windowMin": 5 }]
 * An entry with "kind": "above" opens Above a market cap as a mirrored pair instead (see config/keeper.example.json):
 * { "kind": "above", "coin", "lowId", "highId", "openingPinnedAt", "durationSecs", "menuBps", "quoteLamports",
 *   "priceHistory": [[unix, price], ...], "mayhem": false, "currentBuyPath": true }. The Sampler must file the opening
 * and end Readings under the LOW market's address. quoteLamports and priceHistory (the coin's last hour in its own pool)
 * are supplied by whoever schedules the entry: the keeper has no feed for them yet.
 * Per entry: creates the market (at least 300 s before its Cutoff), seeds $50 at 50¢ when the start lookback closes,
 * waits for the end Reading to finalize, then reports the result. The Sampler role (main.ts) writes the Readings,
 * filed under the Predict market's address, so run it for the same schedule.
 */
import { readFileSync } from "node:fs";
import { address, type Address } from "@solana/kit";
import { collateralMintFromEnv } from "@flashstep/predict-client";
import { rpcChain } from "./chain.ts";
import { MarketKeeper } from "./keeper.ts";
import { fileTopUpStore, rpcSplitPayout, rpcYesHolders } from "./topup.ts";
import { rpcSender } from "./keeper-send.ts";
import { loadSigner } from "./signer.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} is not set`); })();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const resolver = await loadSigner(process.env);
const predict = rpcChain(need("KEEPER_PREDICT_RPC"));
const keeper = new MarketKeeper({
  resolver: resolver as never,
  readingsProgram: address(need("CRANK_PROGRAM_ID")),
  collateralMint: collateralMintFromEnv(process.env.PREDICT_COLLATERAL_MINT),
  chain: predict,
  readingsChain: rpcChain(need("KEEPER_READINGS_RPC")),
  send: rpcSender(need("KEEPER_PREDICT_RPC"), resolver as never),
  log: e => console.log(JSON.stringify(e)),
  topUp: { yesHolders: rpcYesHolders(need("KEEPER_PREDICT_RPC")), getSlot: predict.getSlot, payout: rpcSplitPayout(need("KEEPER_PREDICT_RPC"), resolver as never, process.env.TOPUP_DIR ?? "./topups"), store: fileTopUpStore(process.env.TOPUP_DIR ?? "./topups") },
});

const untilClock = async (unix: number) => {
  while ((await predict.getClockUnix()) < unix) await sleep(1000);
};

type UpDown = { kind?: "updown"; marketId: string; coin: string; startPinnedAt: number; windowMin: number };
type Above = { kind: "above"; coin: string; lowId: string; highId: string; openingPinnedAt: number; durationSecs: number; menuBps: number; quoteLamports: string; priceHistory: [number, number][]; mayhem?: boolean; currentBuyPath?: boolean };
const schedule = JSON.parse(readFileSync(need("KEEPER_SCHEDULE"), "utf8")) as (UpDown | Above)[];

const retryUntilFinalized = async <T>(f: () => Promise<T>): Promise<T> => {
  for (;;) {
    try {
      return await f();
    } catch (e) {
      if (!/not finalized|no Reading/.test(String(e))) throw e; // the Sampler is still finalizing: try again
      await sleep(2000);
    }
  }
};

const resolveAndResume = (market: Address, resolve: () => Promise<unknown>) => retryUntilFinalized(async () => {
  try {
    if (await keeper.marketState(market) === "resolved") await keeper.resumeTopUp(market);
    else await resolve();
  } catch (e) {
    if (!/awaiting finalization/.test(String(e))) throw e;
    throw new Error("Split payout not finalized yet", { cause: e });
  }
});

await Promise.all(
  schedule.map(async s => {
    if (s.kind === "above") {
      await untilClock(s.openingPinnedAt);
      const r = await retryUntilFinalized(() => keeper.openAbovePair({
          coin: s.coin,
          marketIds: { low: BigInt(s.lowId), high: BigInt(s.highId) },
          openingPinnedAt: s.openingPinnedAt,
          durationSecs: s.durationSecs,
          menuBps: s.menuBps,
          quoteLamports: BigInt(s.quoteLamports),
          priceHistory: s.priceHistory,
          coinFacts: { isMayhem: s.mayhem ?? false, currentBuyPath: s.currentBuyPath ?? true },
      }));
      if (!r?.offered) return console.log(JSON.stringify({ event: "not-offered", coin: s.coin, reason: r?.reason, message: r?.message }));
      await untilClock(r.endPinnedAt);
      await Promise.all([r.low, r.high].map(side => resolveAndResume(side.market, () =>
        keeper.resolveAboveCap({ market: side.market, readingKey: r.readingKey, thresholdLamports: side.thresholdLamports, endPinnedAt: r.endPinnedAt }))));
      return;
    }
    const m = await keeper.createUpOrDown({ marketId: BigInt(s.marketId), coin: s.coin, startPinnedAt: s.startPinnedAt, windowMin: s.windowMin });
    await untilClock(s.startPinnedAt);
    await retryUntilFinalized(async () => {
      const seed = await keeper.seed({ market: m.market, startPinnedAt: s.startPinnedAt });
      if (!seed.seeded && seed.reason === "reading-pending") throw new Error("Opening Reading not finalized");
    });
    await untilClock(m.endPinnedAt);
    await resolveAndResume(m.market, () => keeper.resolve({ market: m.market, startPinnedAt: s.startPinnedAt, endPinnedAt: m.endPinnedAt }));
  }),
);
