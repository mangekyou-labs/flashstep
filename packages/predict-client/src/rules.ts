/** The rules Predict leaves to us: which Windows we offer, when a market may be made, and how a result is reported. */

/** Predict refuses a market whose `end_ts` is not more than this many seconds away. */
export const MIN_MARKET_SECS = 300;
/** The end Reading's lookback starts at the Cutoff; its pin is this long after. */
export const LOOKBACK_SECS = 30;
/** Up or down is offered at these Windows only. */
export const UP_OR_DOWN_WINDOWS_MIN = [5, 15] as const;
export type WindowMin = (typeof UP_OR_DOWN_WINDOWS_MIN)[number];

export type UpOrDownPlan = {
  /** The Cutoff, which is Predict's `end_ts`. */
  endTs: number;
  /** Seed the market now: the start lookback has closed. Swaps fail while `l_zero` is 0. */
  seedAt: number;
  endPinnedAt: number;
};

export function planUpOrDown(a: { now: number; startPinnedAt: number; windowMin: number }): UpOrDownPlan {
  if (!(UP_OR_DOWN_WINDOWS_MIN as readonly number[]).includes(a.windowMin)) throw new Error("Up or down Windows are 5 or 15 minutes");
  const endTs = a.startPinnedAt + a.windowMin * 60;
  if (!(endTs > a.now + MIN_MARKET_SECS)) throw new Error(`Predict needs a market created more than ${MIN_MARKET_SECS} s before its Cutoff`);
  return { endTs, seedAt: a.startPinnedAt, endPinnedAt: endTs + LOOKBACK_SECS };
}

export type ReadingFacts = { medianPrice: bigint; thin: boolean; finalized: boolean };
export type Outcome = { outcome: "yes" } | { outcome: "no" } | { outcome: "split"; why: "tie" | "thin" };

/** YES if the coin's end Reading is above its start Reading. A Tie or a thin Reading at either end is a Split. */
export function decideUpOrDown(start: ReadingFacts, end: ReadingFacts): Outcome {
  if (!start.finalized || !end.finalized) throw new Error("a Reading is not finalized yet");
  if (start.thin || end.thin) return { outcome: "split", why: "thin" };
  if (end.medianPrice === start.medianPrice) return { outcome: "split", why: "tie" };
  return { outcome: end.medianPrice > start.medianPrice ? "yes" : "no" };
}

/** Predict has two sides. In phase 1 a Split is resolved No, then YES holders are topped up to 50¢ by the crank. */
export function winningSideFor(o: Outcome): "Yes" | "No" {
  return o.outcome === "yes" ? "Yes" : "No";
}

export const DEFAULT_TOLERANCE_BPS = 200;

/** `min_output` = simulated output x (1 - tolerance), rounded down. The SDK's float estimate is display only. */
export function minOutput(simulated: bigint, toleranceBps = DEFAULT_TOLERANCE_BPS): bigint {
  if (!Number.isInteger(toleranceBps) || toleranceBps < 0 || toleranceBps > 10_000) throw new Error("tolerance must be 0 to 10000 bps");
  return (simulated * BigInt(10_000 - toleranceBps)) / 10_000n;
}
