/**
 * The Crank service, Market keeper role (phase 1, Predict on devnet). Config is all environment:
 *   CRANK_SIGNER             Keychain backend config (JSON) for the RESOLVER key: it becomes market.authority. New each game day.
 *   KEEPER_PREDICT_RPC       a devnet RPC (reads, clock, and where the keeper's transactions land)
 *   KEEPER_READINGS_RPC      a mainnet RPC: the Readings program is on mainnet
 *   CRANK_PROGRAM_ID         the Readings program id
 *   KEEPER_SCHEDULE          path to a JSON list [{ "marketId": "1", "coin": "$BONK", "startPinnedAt": 1800000000, "windowMin": 5 }]
 * Per entry: creates the market (at least 300 s before its Cutoff), seeds $50 at 50¢ when the start lookback closes,
 * waits for the end Reading to finalize, then reports the result. The Sampler role (main.ts) writes the Readings,
 * filed under the Predict market's address, so run it for the same schedule.
 */
import { readFileSync } from "node:fs";
import { address } from "@solana/kit";
import { rpcChain } from "./chain.ts";
import { MarketKeeper } from "./keeper.ts";
import { rpcSender } from "./keeper-send.ts";
import { loadSigner } from "./signer.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} is not set`); })();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const resolver = await loadSigner(process.env);
const predict = rpcChain(need("KEEPER_PREDICT_RPC"));
const keeper = new MarketKeeper({
  resolver: resolver as never,
  readingsProgram: address(need("CRANK_PROGRAM_ID")),
  chain: predict,
  readingsChain: rpcChain(need("KEEPER_READINGS_RPC")),
  send: rpcSender(need("KEEPER_PREDICT_RPC"), resolver as never),
  log: e => console.log(JSON.stringify(e)),
});

const untilClock = async (unix: number) => {
  while ((await predict.getClockUnix()) < unix) await sleep(1000);
};

const schedule = JSON.parse(readFileSync(need("KEEPER_SCHEDULE"), "utf8")) as { marketId: string; coin: string; startPinnedAt: number; windowMin: number }[];
await Promise.all(
  schedule.map(async s => {
    const m = await keeper.createUpOrDown({ marketId: BigInt(s.marketId), coin: s.coin, startPinnedAt: s.startPinnedAt, windowMin: s.windowMin });
    await untilClock(s.startPinnedAt);
    await keeper.seed({ market: m.market, startPinnedAt: s.startPinnedAt });
    await untilClock(m.endPinnedAt);
    for (;;) {
      try {
        await keeper.resolve({ market: m.market, startPinnedAt: s.startPinnedAt, endPinnedAt: m.endPinnedAt });
        break;
      } catch (e) {
        if (!/not finalized|no Reading/.test(String(e))) throw e; // the Sampler is still finalizing: try again
        await sleep(2000);
      }
    }
  }),
);
