/**
 * The view: what the screen shows, already decided and already formatted. Components render
 * these and send back actions; they hold no logic of their own.
 */
import type { ShareOption } from "~/share/options";
import type { Money, Tone } from "./format";
import type { GameStatus, MarketStatus, Result, Side } from "./types";
import type { Action } from "./ui";

export type TabId = "positions" | "games" | "streams";
export type Target = { kind: "game"; id: string } | { kind: "market"; id: string };

export type Chip = { label: string; tone: "ink" | "live" | "warn" | "win" | "lose" };

export type RowAction = {
  label: string;
  kind: "claim" | "sell";
  disabled: boolean;
  disabledReason?: string;
  /** What the button does: the component just dispatches it. */
  intent: Action;
};

export type PositionRowView = {
  key: string;
  dot: "claim" | "soon" | "idle";
  demo: boolean; // a Stream position: tagged Demo
  title: string;
  side?: Side;
  sub: string;
  value: string;
  pl: Money;
  action?: RowAction;
  open: Target;
};

export type ExposureLineView = {
  title: string;
  demo: boolean;
  ifSoldNow: string;
  mostWin: string;
  mostLose: string;
};

export type WhatIfGameView = {
  gameId: string;
  title: string;
  options: { result: Result; label: string; selected: boolean }[];
};

export type PositionsView = {
  claim: PositionRowView[];
  next: PositionRowView[];
  /** Under Ready to claim when a Game win is waiting: Jupiter auto-claims within 24 hours. */
  claimNote: string | null;
  emptyText: string | null;
  /** The rail (at most 5, `rail: true`) then any other unheld live Stream markets. */
  find: { key: string; title: string; sub: string; open: Target; rail?: boolean }[];
  panel: null | "whatif" | "details" | "liquidity";
  whatIfLabel: string;
  whatIfNote: string | null; // shown while What if is on and the details panel is closed
  whatIfGames: WhatIfGameView[];
  exposure: { real: ExposureLineView; demo: ExposureLineView | null; whatIfText: string | null };
  liquidityVault: { rows: { label: string; value: string }[]; queued: string[] } | null;
  liquidity: { key: string; title: string; sub: string; state: "Withdraw" | "locked"; open: Target }[];
};

export type GameCardView = {
  id: string;
  league: string;
  chip: Chip;
  held: boolean;
  home: string;
  away: string;
  mid: string; // "v" or the score
  prices: { result: Result; label: string; price: string; won: boolean }[] | null;
  dimmed: boolean;
  /** "as of 0:14" once the prices are past twice their refresh target. */
  priceNote: string | null;
  /** Under the score: where it comes from, and that it may be late. Null before kickoff. */
  scoreNote: string | null;
  claim: string | null; // "Claim $x"
  followLabel: string;
  followed: boolean;
  /** What the Follow button sends: the home Team's registry slug, or its name. */
  followKey: string;
  /** Held Games are full tiles; followed-but-unheld ones are one-line rows until expanded. */
  display: "tile" | "row";
  expanded: boolean;
  /** The one-line row text, e.g. "Arsenal 1–0 Chelsea · Live 61'". */
  line: string;
};

export type GamesView = {
  leagues: { label: string; selected: boolean }[];
  sections: { heading: string; collapsed?: boolean; cards: GameCardView[] }[];
  footnote: string;
};

export type MarketCardView = {
  id: string;
  title: string;
  state: Chip;
  chance: string | null; // YES price in cents
  history: number[];
  note: string | null;
  /** Live Sample progress of the closing Reading, e.g. "Samples 41 / ≥20 · slices 5/6". */
  sampleLine: string | null;
  buttons: { side: Side; label: string }[] | null;
  position: { text: string; pl: Money; action: { label: "Claim" | "Sell" | "Redeem"; intent: Action } | null } | null;
  /** "Streamer holds NO · 120 shares", or null until the Streamer's position has been read. */
  streamerPosition: string | null;
};

export type PlayerView =
  | { kind: "embed"; src: string; title: string }
  | { kind: "link"; href: string; label: string; thumbnail?: string }
  | { kind: "placeholder"; label: string };

/** The label and note on a synthetic Streamer's markets: a rehearsal with no broadcast. */
export type RehearsalView = { label: string; note: string };

export type StreamsView = {
  forkPreview: boolean;
  tabs: { id: string; coin: string; held: boolean; selected: boolean; rehearsal: boolean }[];
  stream: null | {
    id: string;
    coin: string;
    /** Set for a synthetic Streamer, which has no player, platform, viewers or holdings. */
    rehearsal: RehearsalView | null;
    byline: string;
    nextClose: string | null;
    holdNote: string | null;
    /** "known wallets only" once either wallet holds 5% or more. */
    holdBadge: string | null;
    player: PlayerView | null;
    /** Templates not offered for this coin, with why. */
    unavailable: string[];
    platform: string | null;
    viewers: string | null;
    markets: MarketCardView[];
  };
};

export type TicketView = {
  title: string;
  currency: "USDC" | "Demo USDC";
  mode: "buy" | "sell";
  amountText: string;
  quickAmounts: number[];
  slippage: { pct: number; selected: boolean }[];
  /** Rows of "label: value", ready to print. */
  rows: { label: string; value: string }[];
  minOut: string | null; // "12.3 contracts", also in rows
  previewError: string | null;
  warning: string | null;
  /** The one-time Predict disclosure, shown with the first-trade button on a Stream market. */
  disclosure: { title: string; points: string[] } | null;
  button: {
    label: string;
    kind: "buy" | "sell" | "sign-in" | "faucet" | "deposit" | "first-trade" | "none";
    disabled: boolean;
    note: string | null;
  };
};

export type WhoSettles = { title: "Who settles this?"; body: string; worstCase: string };

/** The published evidence for a result, and the Check that recomputes it in the browser. */
export type ReportView = {
  /** Only on a Split. */
  splitLabel: string | null;
  payLine: string | null;
  links: { label: string; href: string }[];
  readings: { label: string; sampleCount: string; median: string }[];
  rule: string;
  topUp: { summary: string; holders: string[] } | null;
  unresolvedNote: string;
  check: { label: "Check"; state: "idle" | "running" | "ok" | "disagrees" | "unavailable"; message: string | null } | null;
};

export type DetailView =
  | {
      kind: "game";
      id: string;
      title: string;
      share: ShareOption[];
      league: string;
      chip: Chip;
      score: { home: string; mid: string; away: string };
      settleLabel: string;
      /** "Who settles this?": who decides the result, and the worst case in dollars. */
      whoSettles: WhoSettles;
      regionNote: string | null;
      results: { result: Result; label: string; price: string; selected: boolean }[] | null;
      sides: { side: Side; selected: boolean }[] | null;
      ticket: TicketView | null;
      settled: { text: string; claim: string | null; note: string | null } | null;
      follows: { name: string; label: string; followed: boolean }[];
      /** Live Games to look at next, only on a settled Game (a shared link to a finished market). */
      more: { id: string; title: string; score: string }[];
    }
  | {
      kind: "market";
      id: string;
      title: string;
      share: ShareOption[];
      badges: string[];
      chance: string;
      chanceLabel: string;
      history: number[];
      note: string | null;
      settleLabel: string;
      /** "Who settles this?": who decides the result, and the worst case in dollars. */
      whoSettles: WhoSettles;
      /** "Resolver key: 8Fq3…vN2k": who reports the result in phase 1. Null until the market names one. */
      resolver: string | null;
      sides: { side: Side; label: string; selected: boolean }[] | null;
      ticket: TicketView | null;
      /** `redeem` is set when the market is past its end pin with no result and the Trader holds both sides. */
      position: { text: string; claim: string | null; redeem: { label: string; note: string } | null } | null;
      /** The Trader's latest trade, claim or redemption on this market. While it runs, its text replaces the button's label. */
      trade: { state: "running" | "done" | "failed"; text: string } | null;
      liquidity: string | null;
      /** Above a market cap: "Liquidity cap $360, advisory ...". Null for Up or down. */
      liquidityCap: string | null;
      /** Null until the market has a result. */
      report: ReportView | null;
      more: { id: string; title: string; price: string }[];
      /** Set, with no `stream`, on a synthetic Streamer's market. */
      rehearsal: RehearsalView | null;
      stream: { byline: string; holdNote: string | null; platform: string } | null;
    };

/** The Follow controls and the new Trader's first screen. */
export type DiscoverView = {
  /** Nothing followed and nothing held: the first screen shows top Games and every live Stream. */
  newTrader: boolean;
  leagues: { name: string; followed: boolean }[];
  query: string;
  search: { key: string; name: string; followed: boolean; leagues: number }[];
  topGames: GameCardView[];
  liveStreams: { id: string; coin: string; streamer: string; platform: string; viewers: string; markets: number }[];
};

export type HeaderView =
  | { signedIn: false; title: string }
  | {
      signedIn: true;
      games: { label: string; value: string; pl: Money };
      streams: { label: string; value: string; pl: Money; tag: "Demo" } | null;
      balances: { usdc: string; demo: string | null };
    };

export type ScreenView =
  | { kind: "blocked"; title: string; body: string }
  | {
      kind: "screen";
      header: HeaderView;
      banners: string[];
      /** "Sign in to keep your Follows on every device.", once, until dismissed. */
      followNudge: string | null;
      tab: TabId;
      positions: PositionsView;
      games: GamesView;
      streams: StreamsView;
      discover: DiscoverView;
      detail: DetailView | null;
    };

export type { GameStatus, MarketStatus, Tone };
