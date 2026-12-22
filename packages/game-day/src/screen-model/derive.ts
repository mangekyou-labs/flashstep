/** Derivations from raw sources: statuses, countdowns, position values and Exposure. Pure. */
import type {
  Exposure,
  GamePosition,
  GameStatus,
  MarketOutcome,
  Line,
  MarketStatus,
  ReadingProgress,
  Result,
  Side,
  Snapshot,
  SlateGame,
  StreamMarketSource,
  StreamPosition,
  StreamSource,
} from "./types";

export const GAME_MIN_USD = 5;
export const STREAM_MIN_USD = 1;
/** A price or score older than this many refresh targets shows as delayed. */
export const STALE_TARGETS = 2;
/** Default refresh target for a live or held Game, in seconds. */
export const LIVE_TARGET_S = 5;
/** Game prices older than this, and older than three targets, block buying and selling. */
export const NO_BUY_STALE_S = 30;
/** How long after full time Jupiter normally writes the result onchain. */
export const SETTLE_WAIT_S = 45;
/** The Crank is "delayed" once its leader heartbeat is older than this. */
export const CRANK_HEARTBEAT_STALE_S = 15;

export function crankStale(snap: Pick<Snapshot, "now" | "crank">): boolean {
  if (!snap.crank) return false;
  return snap.crank.leaderBeatAt === null || snap.now - snap.crank.leaderBeatAt > CRANK_HEARTBEAT_STALE_S;
}

/** A market this long past its end Reading's lookback with no result is Late. */
export const CRANK_LATE_AFTER_S = 600;

export const sideCents = (yes: number, side: Side): number => (side === "YES" ? yes : 100 - yes);

/* ---------- Games ---------- */

export type GameState = {
  src: SlateGame;
  id: string;
  status: GameStatus;
  kickoffIn: number;
  awaitingLeft: number;
  priceAge: number;
  stale: boolean;
  noBuy: boolean;
  /** Seconds since the last score poll, or null when the Game has no score feed. */
  scoreAge: number | null;
  scoreStale: boolean;
  /** The Trader's unclaimed positions in this Game. */
  held: GamePosition[];
  /** Held positions whose market has a result, so they can be claimed. */
  settledHeld: GamePosition[];
  /** What a held position's market resolved to, or undefined while Polymarket hasn't reported. */
  outcomeOf: (p: GamePosition) => MarketOutcome | undefined;
};

/** Dollars a position pays. A Split pays 50¢ a share to either side; a refund returns the cost. */
export function payout(o: MarketOutcome, p: GamePosition): number {
  if (o === "split") return p.contracts / 2;
  if (o === "refund") return p.cost;
  return (o === "yes") === (p.side === "YES") ? p.contracts : 0;
}

/**
 * Claimable flips from chain: a position with a `marketIdHash` settles only when its `MarketResult` is in
 * `results`. Fixture positions without a hash fall back to the Slate's resolved result.
 */
export function gameState(g: SlateGame, positions: GamePosition[], now: number, results: Record<string, MarketOutcome> = {}): GameState {
  const held = positions.filter(p => p.gameId === g.id && !p.claimed);
  const outcomeOf = (p: GamePosition): MarketOutcome | undefined => {
    if (p.marketIdHash !== undefined) return results[p.marketIdHash];
    if (g.phase !== "resolved" || !g.result) return undefined;
    return didWin(g, p, g.result) === (p.side === "YES") ? "yes" : "no";
  };
  const settledHeld = held.filter(p => outcomeOf(p) !== undefined);
  const status: GameStatus =
    settledHeld.length > 0
      ? "claimable"
      : g.phase === "scheduled"
        ? "upcoming"
        : g.phase === "inplay"
          ? "live"
          : g.phase === "fulltime" || held.length > 0
            ? "awaiting"
            : "done";
  const priceAge = Math.max(0, now - g.pricesAt);
  const target = g.pricesTarget ?? LIVE_TARGET_S;
  const scoreAge = g.scoresAt === undefined ? null : Math.max(0, now - g.scoresAt);
  return {
    src: g,
    id: g.id,
    status,
    kickoffIn: g.kickoffAt - now,
    awaitingLeft: Math.max(0, (g.fulltimeAt ?? now) + SETTLE_WAIT_S - now),
    priceAge,
    stale: priceAge > STALE_TARGETS * target,
    noBuy: priceAge > Math.max(NO_BUY_STALE_S, 3 * target),
    scoreAge,
    scoreStale: scoreAge !== null && scoreAge > STALE_TARGETS * LIVE_TARGET_S,
    held,
    settledHeld,
    outcomeOf,
  };
}

export const gameSettled = (g: GameState): boolean => g.status === "claimable" || g.status === "done";

export function didWin(g: SlateGame, p: GamePosition, result: Result): boolean {
  if (p.kind === "result") return p.side === "YES" ? p.result === result : p.result !== result;
  const yes = g.score[0] + g.score[1] > (p.overGoals ?? 2);
  return p.side === "YES" ? yes : !yes;
}

/** Mark now, or payout if settled or hypothetical (What if). */
export function gamePosValue(g: GameState, p: GamePosition, hypo?: Result): number {
  if (hypo && p.kind === "result") return didWin(g.src, p, hypo) ? p.contracts : 0;
  const o = g.outcomeOf(p);
  if (o) return payout(o, p);
  const yes = p.kind === "result" ? g.src.prices[p.result!] : (p.otherPrice ?? 50);
  return (p.contracts * sideCents(yes, p.side)) / 100;
}

/* ---------- Stream markets ---------- */

export type MarketState = {
  src: StreamMarketSource;
  id: string;
  status: MarketStatus;
  opensIn: number;
  closesIn: number;
  lookbackLeft: number;
  /** Seconds past the end Reading's lookback with no result, once Late. */
  lateFor: number;
  late: boolean;
  /** Not open yet and the Crank is delayed: it will not open until the heartbeat is back. */
  openingPaused: boolean;
  reading?: ReadingProgress;
};

export function marketState(
  m: StreamMarketSource,
  now: number,
  readings: Record<string, ReadingProgress>,
  crankIsStale = false,
): MarketState {
  const lookbackEnd = m.closesAt + m.lookbackSecs;
  const status: MarketStatus = m.outcome
    ? m.outcome
    : now < m.closesAt && (now < m.opensAt || m.waitingForOpen)
      ? "opens"
      : now < m.closesAt
        ? "trading"
        : "closed";
  const late = status === "closed" && now - lookbackEnd >= CRANK_LATE_AFTER_S;
  return {
    src: m,
    id: m.id,
    status,
    opensIn: Math.max(0, m.opensAt - now),
    closesIn: Math.max(0, m.closesAt - now),
    lookbackLeft: Math.max(0, lookbackEnd - now),
    lateFor: late ? Math.max(0, now - lookbackEnd) : 0,
    late,
    openingPaused: status === "opens" && crankIsStale,
    reading: readings[m.id],
  };
}

export const marketSettled = (m: MarketState): boolean =>
  m.status === "yes" || m.status === "no" || m.status === "split";

export function streamPositions(m: StreamMarketSource): StreamPosition[] {
  return m.positions ?? (m.position ? [m.position] : []);
}

export function streamClaimable(m: MarketState, pos: StreamPosition): boolean {
  if (m.status === "yes" || m.status === "no") return pos.side.toLowerCase() === m.status;
  return m.status === "split" && (!m.src.positions || (pos.side === "NO" && !!m.src.report?.topUp));
}

/** Shares no bigger than this are float noise: half a base unit. */
const DUST = 0.0000005;

/** YES and NO that can be redeemed together for $1 a pair, and the unmatched rest of the larger side. Null without both sides. */
export function heldPairs(m: StreamMarketSource): { pairs: number; left: { side: Side; shares: number } | null } | null {
  const shares = (side: Side) => streamPositions(m).reduce((sum, p) => sum + (p.side === side ? p.shares : 0), 0);
  const [yes, no] = [shares("YES"), shares("NO")];
  const pairs = Math.min(yes, no);
  if (pairs <= DUST) return null;
  const rest = Math.abs(yes - no);
  return { pairs, left: rest > DUST ? { side: yes > no ? "YES" : "NO", shares: rest } : null };
}

export function streamPosValue(m: MarketState, pos = streamPositions(m.src)[0]): number {
  if (!pos) return 0;
  const { side, shares } = pos;
  if (m.status === "yes") return side === "YES" ? shares : 0;
  if (m.status === "no") return side === "NO" ? shares : 0;
  if (m.status === "split") return shares * 0.5; // Split pays 50 cents a share
  return (shares * sideCents(m.src.chance, side)) / 100;
}

export type StreamState = { src: StreamSource; markets: MarketState[] };

export const streamStates = (snap: Snapshot): StreamState[] =>
  snap.streams.map(s => ({ src: s, markets: s.markets.map(m => marketState(m, snap.now, snap.readings, crankStale(snap))) }));

/** A Stream market's status now, or undefined if the snapshot does not have it. */
export const marketStatus = (snap: Snapshot, id: string): MarketStatus | undefined => {
  const source = snap.streams.flatMap(s => s.markets).find(m => m.id === id);
  return source && marketState(source, snap.now, snap.readings, crankStale(snap)).status;
};

export const gameStates = (snap: Snapshot): GameState[] =>
  snap.slate.map(g => gameState(g, snap.positions, snap.now, snap.marketResults));

/* ---------- Exposure ---------- */

const zero = (): Line => ({ value: 0, maxWin: 0, maxLoss: 0, claimable: 0 });

/** Exposure per currency, never summed. Liquidity is not part of it. */
export function exposure(games: GameState[], streams: StreamState[], whatIf: Record<string, Result | undefined> = {}): Exposure {
  const real = zero();
  const demo = zero();
  for (const g of games)
    for (const p of g.held) {
      const hypo = p.kind === "result" ? whatIf[g.id] : undefined;
      const v = gamePosValue(g, p, hypo);
      real.value += v;
      if (g.outcomeOf(p)) real.claimable += v;
      else if (hypo || g.status === "awaiting") {
        /* a hypothetical or awaited result leaves nothing to win or lose on this position */
      } else {
        real.maxWin += p.contracts - p.cost;
        real.maxLoss += p.cost;
      }
    }
  for (const s of streams)
    for (const m of s.markets) for (const pos of streamPositions(m.src)) {
      const v = streamPosValue(m, pos);
      demo.value += v;
      if (streamClaimable(m, pos)) demo.claimable += v;
      else if (!marketSettled(m) && pos.cost !== null) {
        demo.maxWin += pos.shares - pos.cost;
        demo.maxLoss += pos.cost;
      }
    }
  return { real, demo };
}

/** Headline value and profit or loss on everything held, per currency. */
export function totals(games: GameState[], streams: StreamState[]) {
  const t = { real: { value: 0, pl: 0 }, demo: { value: 0, pl: 0 } };
  for (const g of games)
    for (const p of g.held) {
      const v = gamePosValue(g, p);
      t.real.value += v;
      t.real.pl += v - p.cost;
    }
  for (const s of streams)
    for (const m of s.markets) for (const pos of streamPositions(m.src)) {
        const v = streamPosValue(m, pos);
        t.demo.value += v;
        if (pos.cost !== null) t.demo.pl += v - pos.cost;
      }
  return t;
}

/* ---------- trade preview (mock pricing until the pm-AMM and Jupiter quotes are wired) ---------- */

export type Preview = { out: number; avg: number; impact: number; fee: number; minOut: number; payout: number };

/** Stream: pm-AMM-ish. The depth constant stands in for pool depth until the AMM is wired. */
export function previewStream(chance: number, side: Side, amount: number, slippage: number, feeRate = 0.02): Preview {
  const p = sideCents(chance, side) / 100;
  const fee = amount * feeRate;
  const depth = 90;
  const impact = Math.min(0.4, (amount / depth) * 0.45);
  const avg = Math.min(0.97, p + impact / 2);
  const out = (amount - fee) / avg;
  return { out, avg: avg * 100, impact: impact * 100, fee, minOut: out * (1 - slippage), payout: out };
}

export function previewGame(priceCents: number, amount: number, slippage: number): Preview {
  const p = priceCents / 100;
  const impact = Math.min(0.15, amount / 8000);
  const avg = Math.min(0.99, p + impact / 2);
  const out = amount / avg;
  return { out, avg: avg * 100, impact: impact * 100, fee: 0, minOut: out * (1 - slippage), payout: out };
}
