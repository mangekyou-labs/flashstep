/** One pass over a scheduled market: whichever step is due. Safe to repeat, and safe on two hosts at once (each step is idempotent or fails harmlessly). */
import { isSyntheticId, marketPda } from "@flashstep/predict-client";
import type { Role } from "./heartbeat.ts";
import type { MarketKeeper } from "./keeper.ts";
import type { UpDownJob } from "./streamer-jobs.ts";

export type MarketJob = { marketId: bigint; coin: string; startPinnedAt: number; windowMin: number; /** Named as a rehearsal on chain. */ rehearsal?: boolean };

/** The keeper's work for an Up or down job from the shared jobs file. */
export const upDownMarketJob = (j: UpDownJob): MarketJob => ({ marketId: BigInt(j.marketId), coin: j.coin, startPinnedAt: j.startPinnedAt, windowMin: j.windowMin, rehearsal: isSyntheticId(j.streamId) });

/** Seconds after the Cutoff plus the end lookback: the end Reading's pin. */
export const endPinnedAt = (j: MarketJob) => j.startPinnedAt + j.windowMin * 60 + 30;

export async function advanceMarket(keeper: MarketKeeper, role: Role, j: MarketJob): Promise<void> {
  if (role !== "leader") return;
  const market = await marketPda(j.marketId);
  const state = await keeper.marketState(market);
  if (state === "missing") {
    await keeper.createUpOrDown(j);
    return;
  }
  if (state === "resolved") return keeper.resumeTopUp(market); // finishes a Split top-up a crash cut short
  await keeper.seed({ market, startPinnedAt: j.startPinnedAt });
  try {
    await keeper.resolve({ market, startPinnedAt: j.startPinnedAt, endPinnedAt: endPinnedAt(j) });
  } catch (e) {
    // too early, or the Sampler is still finalizing: the next pass tries again
    if (!/Cutoff|not finalized|no Reading/.test(String(e))) throw e;
  }
}
