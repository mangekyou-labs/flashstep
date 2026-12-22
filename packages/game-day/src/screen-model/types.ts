/**
 * Source types: the snapshot the screen model reads. Everything here is a raw fact from one
 * source (Slate cache, Jupiter positions, Predict markets, Readings, Follows, region tier, clock).
 * Nothing is derived: statuses, countdowns and totals are the screen model's job.
 * Money is in dollars (USDC or Demo USDC), prices in cents.
 */

import type { PlayerSource } from "~/streams/player";
import type { TeamEntry } from "./follows";

export type Result = "home" | "draw" | "away";
export type Side = "YES" | "NO";

/** Region tiers: Full trades everything, read-only keeps Games view-only, blocked sees nothing. */
export type Region = "full" | "readonly" | "blocked";

export type GameStatus = "upcoming" | "live" | "awaiting" | "claimable" | "done";
export type MarketStatus = "opens" | "trading" | "closed" | "yes" | "no" | "split";

export type Line = { value: number; maxWin: number; maxLoss: number; claimable: number };
/** Separate Game and Stream calculations. Phase 1 displays them as separate currencies. */
export type Exposure = { real: Line; demo: Line };

/** A Game on the Slate cache. `phase` is the market's own state; the clock decides the rest. */
export type SlateGame = {
  id: string;
  league: string;
  home: string;
  away: string;
  /** Registry slugs, when the Slate service resolved the Team: a Follow on the slug reaches every competition. */
  homeSlug?: string | null;
  awaySlug?: string | null;
  kickoffAt: number; // unix s
  phase: "scheduled" | "inplay" | "fulltime" | "resolved";
  minute: number;
  score: [number, number];
  prices: Record<Result, number>; // cents, YES side
  pricesAt: number; // unix s of the last Jupiter price
  pricesTarget?: number; // seconds between price refreshes for this Game (5 live or held, 30 upcoming); default 5
  scoresAt?: number; // unix s of the last Jupiter score poll; absent when the Game has no score feed
  volume: number; // USD
  result?: Result; // present once resolved onchain (MarketResult)
  fulltimeAt?: number; // unix s, when the match ended
};

/** A Jupiter position (from `/positions` and Position accounts). */
export type GamePosition = {
  id: string;
  gameId: string;
  label: string;
  kind: "result" | "other";
  result?: Result; // for kind result: which result the YES side backs
  overGoals?: number; // for kind other: "Over N.5 goals" resolves YES if total > N
  otherPrice?: number; // cents, YES side, for kind other
  side: Side;
  contracts: number;
  cost: number;
  claimed?: boolean;
  /** Jupiter's 32-hex market id, the seed of the market's `MarketResult` PDA. Absent only in fixtures. */
  marketIdHash?: string;
};

/** What Polymarket's result became on Jupiter's `MarketResult`: a Split pays 50¢ a share, a refund returns the cost. */
export type MarketOutcome = "yes" | "no" | "split" | "refund";

export type Template = "updown" | "mcap";

export type StreamPosition = { side: Side; shares: number; cost: number | null };

/** A Predict (Stream) market with the Trader's position and liquidity in it. */
export type StreamMarketSource = {
  id: string;
  template: Template;
  title: string;
  /** Up or down is offered at 5 or 15 minutes only. */
  windowMin: 5 | 15;
  opensAt: number; // unix s: opening Reading fixed, trading starts
  closesAt: number; // unix s: the Cutoff
  waitingForOpen?: boolean;
  lookbackSecs: number; // end Reading's lookback, starts at the Cutoff
  chance: number; // YES cents
  history: number[];
  outcome?: "yes" | "no" | "split"; // present once the result is reported
  /** Phase 1: the key that reports the result, which is `market.authority` on Predict. */
  resolver?: string;
  /** Per-market swap fee on the USDC leg of a fork market. */
  feeBps?: number;
  /** Why a Split: a Tie, or a thin Reading at either end. */
  splitWhy?: "tie" | "thin";
  report?: ReportSource;
  readingPins?: { market: string; mint: string; start: number; end: number; thresholdLamports?: string; marketId: string };
  position?: StreamPosition;
  positions?: StreamPosition[];
  outcomeMints?: Record<Side, string>;
  /** The Streamer's wallet position in this market. null = read, holds nothing; absent = not read yet. */
  streamerPosition?: { side: Side; shares: number; cost: number } | null;
  liquidity?: { deposit: number; sharePct: number };
  /** Above a market cap: the Liquidity cap in USD fixed at open. Advisory until phase 2. */
  liquidityCapUsd?: number;
};

/** What the Crank published about a result: the two Readings and, on a Split, who was topped up. Amounts are base units (6 decimals). */
export type ReportSource = {
  readings: { label: "Start Reading" | "End Reading"; address: string; pinnedAt: number; sampleCount: number; emptySlices: number; medianPrice: bigint; thin: boolean }[];
  topUp?: { slot: number; holders: { owner: string; shares: bigint; paid: bigint; done?: boolean }[] };
};

type StreamBase = {
  id: string;
  coin: string;
  markets: StreamMarketSource[];
  /** Templates the Crank did not open for this coin. */
  notOffered?: { template: Template; reason: "liquidity" | "ineligible" }[];
};

/** A verified Stream: a Streamer broadcasting on a platform. */
export type LiveStreamSource = StreamBase & {
  synthetic?: undefined;
  streamer: string;
  platform: "Pump.fun" | "Twitch" | "YouTube" | "Kick";
  viewers: number;
  holdPct?: number; // Streamer holds, disclosed (older fixtures; `holdings` wins)
  /** Read live from the Streamer's linked wallet and the coin's creator wallet. */
  holdings?: { streamerPct: number; creatorPct: number | null; knownWalletsOnly: boolean };
  /** Embedded player or link, built from the Stream's URL (`streams/player.ts`). */
  player?: PlayerSource;
};

/** The operator's rehearsal markets on a coin. No Streamer or broadcast is behind it, so it has none of their facts. */
export type SyntheticStreamSource = StreamBase & { synthetic: true };

export type StreamSource = LiveStreamSource | SyntheticStreamSource;

/** Sample progress for a market's end Reading, from the Readings program. */
export type ReadingProgress = {
  samples: number;
  /** Fewest Samples a Reading can have and not be thin (20). */
  needed: number;
  /** 5 s slices of the lookback with a Sample, out of the total (6). Unknown until the log is read. */
  slices?: { filled: number; total: number };
};

export type WalletState = {
  signedIn: boolean;
  via: "email" | "wallet" | null;
  balancesPending: boolean;
  /** A null amount is unknown. */
  usdc: number | null;
  demo: number | null;
  sol: number | null;
  ackStream: boolean; // first-trade self-declaration seen
  ackGame: boolean;
  noDevnet: boolean; // the connected wallet can't use devnet
  /** The wallet is on the OFAC SDN list (screened silently at sign-in): Games go read-only for it. */
  ofac?: boolean;
};

export type LiquidityVaultPosition = {
  shares: number;
  lastEpochValue: number;
  estimatedValue: number;
  feesToday: number | null;
  atRisk: number;
  queued: { kind: "deposit" | "withdrawal"; amount: number }[];
};

export type Snapshot = {
  liveDemoTrades?: "configured" | "unavailable" | "sponsor-unavailable";
  /** Fork trading is enabled only in the loopback development runtime. */
  streamMarketMode?: "fork-preview" | "fork-local";
  liquidityVault?: LiquidityVaultPosition;
  now: number; // unix s, the clock
  region: Region;
  wallet: WalletState;
  follows: string[]; // Teams (registry slug, or name) and leagues (name). Never Streamers or coins.
  /** Team registry from the Slate service, for the Team search. Empty until loaded. */
  teams?: TeamEntry[];
  /** Game ids Jupiter suggests for the Trader, already filtered to the Slate by the service. */
  suggested?: string[];
  slate: SlateGame[];
  positions: GamePosition[];
  /** `MarketResult`s read from chain, by `marketIdHash`. A position is claimable once its market is here. */
  marketResults?: Record<string, MarketOutcome>;
  streams: StreamSource[];
  readings: Record<string, ReadingProgress>; // by market id
  /** The Crank's leader heartbeat (unix s, null = never seen). Absent = not known (fixtures): no banner. */
  crank?: { leaderBeatAt: number | null };
  /** P/L already locked in this session by selling or claiming, so selling never lowers the headline. */
  realized: { real: number; demo: number };
};
