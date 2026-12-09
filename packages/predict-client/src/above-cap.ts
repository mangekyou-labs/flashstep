/**
 * Above a market cap, the Crank's side. A TypeScript mirror of `game-day-math::above_cap`
 * (the Rust crate is the source of truth; `above_cap_golden.json` pins both to the same answers).
 */
import type { Outcome } from "./rules.ts";

export const MENU_BPS = [5000, 8000, 12000, 15000, 20000] as const;
export const MIN_SEED_BPS = 1000;
export const MAX_SEED_BPS = 9000;
export const MIN_V0_USDC = 50_000_000;
/** Above a market cap ends at most this long after its opening Reading. */
export const MAX_ABOVE_CAP_SECS = 2 * 60 * 60;

export function phi(x: number): number {
  if (Number.isNaN(x)) return NaN;
  const a = Math.abs(x);
  if (a > 9) return x > 0 ? 1 : 0;
  const pdf = Math.exp(-0.5 * a * a) / Math.sqrt(2 * Math.PI);
  let term = a;
  let sum = a;
  for (let k = 1; k < 2000; k++) {
    term *= (a * a) / (2 * k + 1);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  const d = pdf * sum;
  return Math.min(1, Math.max(0, x >= 0 ? 0.5 + d : 0.5 - d));
}

const pos = (x: number) => Number.isFinite(x) && x > 0;

export function seedBpsFromVar(capNow: number, threshold: number, varPerSec: number, timeLeftSecs: number): number | null {
  if (!(pos(capNow) && pos(threshold) && pos(varPerSec) && pos(timeLeftSecs))) return null;
  const z = Math.log(capNow / threshold) / Math.sqrt(varPerSec * timeLeftSecs);
  const bps = Math.floor(phi(z) * 10_000 + 0.5);
  return bps >= MIN_SEED_BPS && bps <= MAX_SEED_BPS ? bps : null;
}

/** Variance per second of the log price from `[unixSecs, price]` points: squared log returns over the span. */
export function varPerSec(points: readonly (readonly [number, number])[]): number | null {
  if (points.length < 2) return null;
  let ss = 0;
  for (let i = 1; i < points.length; i++) {
    const [t0, p0] = points[i - 1];
    const [t1, p1] = points[i];
    if (!(t1 > t0) || !(pos(p0) && pos(p1))) return null;
    ss += Math.log(p1 / p0) ** 2;
  }
  return ss / (points[points.length - 1][0] - points[0][0]);
}

/** Two significant figures. */
export function roundReadable(x: number): number {
  if (!pos(x)) return x;
  const p = 1 - Math.floor(Math.log10(x));
  if (p >= 0) {
    const s = 10 ** p;
    return Math.floor(x * s + 0.5) / s;
  }
  const s = 10 ** -p;
  return Math.floor(x / s + 0.5) * s;
}

const MIRROR: Record<number, number> = { 8000: 12000, 12000: 8000, 5000: 20000, 20000: 5000 };
export const mirrorOf = (menuBps: number): number | null => MIRROR[menuBps] ?? null;
export const distanceBps = (menuBps: number) => Math.abs(menuBps - 10_000);

/** Q (lamports) in micro-USDC. `solUsdMicro` is micro-USD per SOL. */
export function quoteUsdc(quoteLamports: bigint, solUsdMicro: bigint): number {
  return Number((quoteLamports * solUsdMicro) / 1_000_000_000n);
}

/** Micro-USD per SOL from a Pyth price and exponent (as stored in a Reading). */
export function solUsdMicroFromPyth(price: bigint, exponent: number): bigint {
  const e = exponent + 6;
  return e >= 0 ? price * 10n ** BigInt(e) : price / 10n ** BigInt(-e);
}

/** Liquidity cap V0 = 1.2% x Q x d in micro-USDC, or null under the $50 floor. */
export function liquidityCapUsdc(quoteUsdcMicro: number, dBps: number): number | null {
  const v = Number((BigInt(Math.floor(quoteUsdcMicro)) * 120n * BigInt(dBps)) / 100_000_000n);
  return v >= MIN_V0_USDC ? v : null;
}

export const upOrDownOffered = (quoteUsdcMicro: number) => liquidityCapUsdc(quoteUsdcMicro, 500) !== null;

export type OpenFacts = { capNowUsd: number; varPerSec: number; timeLeftSecs: number; quoteUsdc: number };
export type SidePlan = { menuBps: number; thresholdUsd: number; seedBps: number; capUsdc: number };
export type PairPlan = { low: SidePlan; high: SidePlan };
export type NotOffered = "BadInput" | "NoMirror" | "SeedOutOfRange" | "NotEnoughLiquidity";

function side(f: OpenFacts, menuBps: number): SidePlan | NotOffered {
  const thresholdUsd = roundReadable((f.capNowUsd * menuBps) / 10_000);
  const seedBps = seedBpsFromVar(f.capNowUsd, thresholdUsd, f.varPerSec, f.timeLeftSecs);
  if (seedBps === null) return "SeedOutOfRange";
  const capUsdc = liquidityCapUsdc(f.quoteUsdc, distanceBps(menuBps));
  if (capUsdc === null) return "NotEnoughLiquidity";
  return { menuBps, thresholdUsd, seedBps, capUsdc };
}

/** The mirrored pair holding `menuBps`. If either side can't be offered, neither is. */
export function planPair(f: OpenFacts, menuBps: number): PairPlan | NotOffered {
  if (!(pos(f.capNowUsd) && pos(f.varPerSec) && pos(f.timeLeftSecs))) return "BadInput";
  const other = mirrorOf(menuBps);
  if (other === null) return "NoMirror";
  const [lo, hi] = menuBps < other ? [menuBps, other] : [other, menuBps];
  const low = side(f, lo);
  const high = side(f, hi);
  if (typeof low === "string") return low;
  if (typeof high === "string") return high;
  return { low, high };
}

export type CoinFacts = { mintAuthorityRevoked: boolean; isMayhem: boolean; currentBuyPath: boolean };
export function aboveCapEligibility(c: CoinFacts): { ok: true } | { ok: false; why: string } {
  if (!c.mintAuthorityRevoked) return { ok: false, why: "mint authority is not revoked" };
  if (c.isMayhem) return { ok: false, why: "mayhem coin" };
  if (!c.currentBuyPath) return { ok: false, why: "older buy path" };
  return { ok: true };
}

/** The threshold in lamports of market cap, fixed when the market opens (Readings are in SOL). */
export function thresholdLamports(thresholdUsd: number, solUsdMicro: bigint): bigint {
  // thresholdUsd is a two-figure number, so go through micro-USD as an integer
  const micro = BigInt(Math.round(thresholdUsd * 1_000_000));
  return (micro * 1_000_000_000n) / solUsdMicro;
}

const fmtUsd = (x: number) => {
  if (x >= 1e9) return `$${+(x / 1e9).toPrecision(2)}B`;
  if (x >= 1e6) return `$${+(x / 1e6).toPrecision(2)}M`;
  if (x >= 1e3) return `$${+(x / 1e3).toPrecision(2)}K`;
  return `$${x.toFixed(2)}`;
};

export function aboveCapName(coin: string, thresholdUsd: number, endTs: number): string {
  const d = new Date(endTs * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${coin} above ${fmtUsd(thresholdUsd)} cap by ${hh}:${mm} UTC`;
}

export type CapReading = { marketCapLamports: bigint | null; thin: boolean; finalized: boolean };
/** YES if the end market cap is above the threshold. A Tie, a thin Reading or an unknown cap is a Split. */
export function decideAboveCap(thresholdLamportsV: bigint, end: CapReading): Outcome {
  if (!end.finalized) throw new Error("a Reading is not finalized yet");
  if (end.thin || end.marketCapLamports === null) return { outcome: "split", why: "thin" };
  if (end.marketCapLamports === thresholdLamportsV) return { outcome: "split", why: "tie" };
  return { outcome: end.marketCapLamports > thresholdLamportsV ? "yes" : "no" };
}
