/**
 * A Trader can still hold a rehearsal market that `/streams` no longer lists: the feature was turned off, or newer
 * markets replaced it. The service still answers for it by id, so the holder can see the result and claim.
 */
import { syntheticIdMint } from "@flashstep/predict-client";
import type { ChainUpdate } from "~/slate/client";
import type { BroadcastStream } from "./broadcast";
import type { ConsoleStream, SyntheticStream } from "./console-client";
import { decodeStreamMarket } from "./live";

/** Market ids to look up: synthetic, held by the Trader, and in no synthetic listing. */
export function unlistedHeldMarkets(
  catalog: ConsoleStream[],
  syntheticMarkets: string[],
  marketAccounts: Record<string, ChainUpdate>,
  holdings: ReadonlyMap<string, number>,
): string[] {
  const listed = new Set(catalog.filter(stream => stream.synthetic).flatMap(stream => stream.markets ?? []).map(market => market.account));
  return syntheticMarkets.flatMap(account => {
    const update = marketAccounts[account];
    const market = update && !listed.has(account) ? decodeStreamMarket(update, 0)?.market : undefined;
    return market && (holdings.has(market.yesMint) || holdings.has(market.noMint)) ? [String(market.marketId)] : [];
  });
}

/** The catalog with the looked-up markets under their coin's synthetic entry. */
export function withRestored(catalog: ConsoleStream[], found: BroadcastStream[]): ConsoleStream[] {
  return found.reduce((streams, { id, synthetic, markets }) => {
    if (!synthetic) return streams;
    const entry = streams.find(stream => stream.synthetic && stream.id === id);
    if (!entry) {
      const restored: SyntheticStream = {
        id, synthetic, verified: false, ended: false, mint: markets[0]?.mint ?? syntheticIdMint(id), coin: markets[0]?.coin, markets,
      };
      return [...streams, restored];
    }
    const listed = entry.markets ?? [];
    const missing = markets.filter(market => !listed.some(item => item.account === market.account));
    return streams.map(stream => stream === entry ? { ...stream, markets: [...listed, ...missing] } : stream);
  }, catalog);
}
