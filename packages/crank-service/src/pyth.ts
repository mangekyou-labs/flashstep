/** Where the Pyth SOL/USD price account for a Reading comes from. */
import { type Address } from "@solana/kit";
import { decodePythUpdate } from "./accounts.ts";
import type { Chain } from "./chain.ts";
import { PYTH_RECEIVER, PYTH_SOL_USD_FEED_HEX, sponsoredSolUsdFeed } from "./programs.ts";

/** Returns the account to hand `finalize_reading` for a Reading pinned at `pinnedAt`. Throws if none is good enough yet. */
export type PythSource = { priceAccountAt(pinnedAt: number): Promise<Address> };

export const PYTH_MAX_SKEW_SECS = 30;

/**
 * The sponsored SOL/USD feed Pyth keeps fresh on mainnet. It qualifies while its publish time is within
 * 30 s of the pinned time, fully verified, the right feed. The program checks all of this again.
 */
export function sponsoredFeedSource(chain: Pick<Chain, "getAccountData">): PythSource {
  return {
    async priceAccountAt(pinnedAt) {
      const feed = await sponsoredSolUsdFeed();
      const data = await chain.getAccountData(feed);
      const p = data && decodePythUpdate(data);
      if (!p || !p.verified || p.feedHex !== PYTH_SOL_USD_FEED_HEX) throw new Error("sponsored SOL/USD feed is missing or not verified");
      if (Math.abs(p.publishTime - pinnedAt) > PYTH_MAX_SKEW_SECS)
        throw new Error(`sponsored SOL/USD feed published at ${p.publishTime}, too far from ${pinnedAt}`);
      return feed;
    },
  };
}

export { PYTH_RECEIVER };
