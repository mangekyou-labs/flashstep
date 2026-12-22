/**
 * Fixture snapshots: the prototype's scenes as source data, so the screen is demoable with no
 * chain or Jupiter. Times are relative to NOW so a fixture reads the same whenever it is built.
 */
import type { TeamEntry } from "./follows";
import type { GamePosition, SlateGame, Snapshot, LiveStreamSource, WalletState } from "./types";

/** The day's resolver key (phase 1: `market.authority` on Predict). */
const RESOLVER = "8Fq3pTgZu4mWk1cXrLhJ9aYb7sDe5nQ2oVxCzPrvN2k";
export const NOW = 1_800_000_000;

export const SCENES = ["live", "fork", "new", "stale", "crank-late", "readonly", "blocked", "no-devnet"] as const;
export type Scene = (typeof SCENES)[number];
export const isScene = (v: string | null | undefined): v is Scene => SCENES.includes(v as Scene);

const game = (g: Partial<SlateGame> & Pick<SlateGame, "id" | "league" | "home" | "away">): SlateGame => ({
  kickoffAt: NOW,
  phase: "scheduled",
  minute: 0,
  score: [0, 0],
  prices: { home: 40, draw: 28, away: 32 },
  pricesAt: NOW - 1,
  volume: 250_000,
  ...g,
});

const slate = (): SlateGame[] => [
  game({
    id: "ars-che",
    league: "Premier League",
    home: "Arsenal",
    away: "Chelsea",
    phase: "inplay",
    minute: 61,
    score: [1, 0],
    kickoffAt: NOW - 3660,
    prices: { home: 71, draw: 18, away: 11 },
    volume: 1_840_000,
  }),
  game({
    id: "liv-new",
    league: "Premier League",
    home: "Liverpool",
    away: "Newcastle",
    phase: "resolved",
    minute: 90,
    score: [2, 1],
    kickoffAt: NOW - 9000,
    result: "home",
    prices: { home: 99, draw: 1, away: 0 },
    volume: 920_000,
  }),
  game({
    id: "rma-sev",
    league: "La Liga",
    home: "Real Madrid",
    away: "Sevilla",
    phase: "fulltime",
    minute: 90,
    kickoffAt: NOW - 6000,
    fulltimeAt: NOW - 20, // 25 s left of the 45 s wait
    prices: { home: 3, draw: 95, away: 2 },
    volume: 610_000,
  }),
  game({
    id: "bay-dor",
    league: "Bundesliga",
    home: "Bayern",
    away: "Dortmund",
    phase: "inplay",
    minute: 34,
    kickoffAt: NOW - 2100,
    prices: { home: 56, draw: 24, away: 20 },
    volume: 1_120_000,
  }),
  game({
    id: "int-mil",
    league: "Serie A",
    home: "Inter",
    away: "Milan",
    kickoffAt: NOW + 5400,
    prices: { home: 46, draw: 27, away: 27 },
    volume: 740_000,
  }),
  game({
    id: "bar-atm",
    league: "La Liga",
    home: "Barcelona",
    away: "Atlético",
    kickoffAt: NOW + 9000,
    prices: { home: 52, draw: 25, away: 23 },
    volume: 980_000,
  }),
  game({
    id: "psg-bvb",
    league: "Champions League",
    home: "PSG",
    away: "Dortmund",
    kickoffAt: NOW + 14_400,
    prices: { home: 61, draw: 21, away: 18 },
    volume: 1_500_000,
  }),
  game({
    id: "avl-whu",
    league: "Premier League",
    home: "Aston Villa",
    away: "West Ham",
    phase: "resolved",
    minute: 90,
    score: [1, 1],
    kickoffAt: NOW - 14_000,
    result: "draw",
    prices: { home: 0, draw: 100, away: 0 },
    volume: 300_000,
  }),
];

const positions = (): GamePosition[] => [
  { id: "p1", gameId: "ars-che", label: "Arsenal to win", kind: "result", result: "home", side: "YES", contracts: 60, cost: 27 },
  { id: "p2", gameId: "ars-che", label: "Over 2.5 goals", kind: "other", overGoals: 2, otherPrice: 44, side: "YES", contracts: 25, cost: 10 },
  { id: "p3", gameId: "liv-new", label: "Liverpool to win", kind: "result", result: "home", side: "YES", contracts: 40, cost: 22 },
  { id: "p4", gameId: "rma-sev", label: "Draw", kind: "result", result: "draw", side: "YES", contracts: 30, cost: 9 },
  { id: "p5", gameId: "int-mil", label: "Milan to win", kind: "result", result: "away", side: "NO", contracts: 20, cost: 14 },
];

const history = (c: number): number[] =>
  Array.from({ length: 24 }, (_, i) => Math.max(8, Math.min(92, Math.round(c + Math.sin(i / 2) * 4 + (i - 24) * 0.15))));

const streams = (): LiveStreamSource[] => [
  {
    id: "bonker",
    coin: "$BONKER",
    streamer: "devcook",
    platform: "Pump.fun",
    viewers: 1840,
    holdPct: 4.2,
    markets: [
      {
        id: "bonker-cap",
        template: "mcap",
        title: "Above $120k market cap",
        windowMin: 15,
        opensAt: NOW - 360,
        closesAt: NOW + 540,
        lookbackSecs: 30,
        resolver: RESOLVER,
        chance: 41,
        history: history(41),
        position: { side: "YES", shares: 40, cost: 16.4 },
      },
      {
        id: "bonker-up",
        template: "updown",
        title: "Up in 5 min",
        windowMin: 5,
        opensAt: NOW + 74,
        closesAt: NOW + 74 + 300,
        lookbackSecs: 30,
        resolver: RESOLVER,
        chance: 50,
        history: [],
      },
    ],
  },
  {
    id: "wifhat",
    coin: "$WIFHAT",
    streamer: "rugdoc",
    platform: "Twitch",
    viewers: 920,
    markets: [
      {
        id: "wifhat-up",
        template: "updown",
        title: "Up in 15 min",
        windowMin: 15,
        opensAt: NOW - 805,
        closesAt: NOW + 95,
        lookbackSecs: 30,
        resolver: RESOLVER,
        chance: 57,
        history: history(57),
        position: { side: "NO", shares: 25, cost: 10.75 },
        liquidity: { deposit: 50, sharePct: 62 },
      },
    ],
  },
  {
    id: "pnut2",
    coin: "$PNUT2",
    streamer: "tinybags",
    platform: "YouTube",
    viewers: 310,
    markets: [
      {
        id: "pnut2-cap",
        template: "mcap",
        title: "Above $45k market cap",
        windowMin: 15,
        opensAt: NOW - 930,
        closesAt: NOW - 8, // closed 8 s ago, 22 s of the 30 s lookback left
        lookbackSecs: 30,
        resolver: RESOLVER,
        chance: 63,
        history: history(63),
        position: { side: "YES", shares: 30, cost: 17 },
      },
      {
        id: "pnut2-thin",
        template: "mcap",
        title: "Above $60k market cap",
        windowMin: 15,
        opensAt: NOW - 940,
        closesAt: NOW - 40,
        lookbackSecs: 40,
        resolver: RESOLVER,
        chance: 22,
        history: history(22),
        outcome: "split", // too few Samples
        splitWhy: "thin",
        report: {
          readings: [
            { label: "Start Reading", address: "9xQeWvG816bUx9EP3VfnW2tPnvmC1R8yGo4GKBZqLm3A", pinnedAt: NOW - 940, sampleCount: 41, emptySlices: 0, medianPrice: 27_958_993_476n, thin: false },
            { label: "End Reading", address: "4Nd1mZsKq7bU5vTxY2eHcR8oWpJfL3aGtD6iBnXz9PqC", pinnedAt: NOW - 10, sampleCount: 12, emptySlices: 2, medianPrice: 28_104_000_000n, thin: true },
          ],
          topUp: {
            slot: 412_000_100,
            holders: [
              { owner: RESOLVER, shares: 20_000_000n, paid: 10_000_000n },
              { owner: "Hq7aTgZu4mWk1cXrLhJ9aYb7sDe5nQ2oVxCzPrv9sWe", shares: 5_000_000n, paid: 2_500_000n },
            ],
          },
        },
        position: { side: "YES", shares: 20, cost: 4.4 },
      },
    ],
  },
];

const wallet = (over: Partial<WalletState> = {}): WalletState => ({
  signedIn: true,
  via: "email",
  balancesPending: false,
  usdc: 240,
  demo: 100,
  sol: 0.05,
  ackStream: true,
  ackGame: true,
  noDevnet: false,
  ...over,
});

/** A slice of the Team registry, so the Team search works in fixture mode. */
const teams = (): TeamEntry[] => [
  { slug: "arsenal", name: "Arsenal", aliases: [], leagues: ["epl", "ucl"] },
  { slug: "chelsea", name: "Chelsea", aliases: [], leagues: ["epl", "ucl", "efl"] },
  { slug: "inter", name: "Inter", aliases: ["Internazionale"], leagues: ["sea", "ucl"] },
  { slug: "real-madrid", name: "Real Madrid", aliases: [], leagues: ["lal", "ucl", "cdr"] },
  { slug: "fc-barcelona", name: "Barcelona", aliases: ["FC Barcelona"], leagues: ["lal", "ucl", "cdr"] },
];

const base = (): Snapshot => ({
  now: NOW,
  region: "full",
  wallet: wallet(),
  follows: ["Arsenal", "Premier League", "Inter"],
  teams: teams(),
  slate: slate(),
  positions: positions(),
  streams: streams(),
  readings: { "pnut2-cap": { samples: 4, needed: 6 }, "pnut2-thin": { samples: 1, needed: 6 } },
  realized: { real: 0, demo: 0 },
});

/** One fixture per prototype scene. */
export function sceneSnapshot(scene: Scene): Snapshot {
  const s = base();
  switch (scene) {
    case "fork":
      return {
        ...s,
        streamMarketMode: "fork-preview",
        liquidityVault: {
          shares: 1_200,
          lastEpochValue: 1_245,
          estimatedValue: 1_273.92,
          feesToday: 9.42,
          atRisk: 520,
          queued: [{ kind: "withdrawal", amount: 50 }],
        },
      };
    case "new":
      // A first visit: nothing held, nobody signed in, nothing followed.
      return {
        ...s,
        wallet: wallet({ signedIn: false, via: null, usdc: 0, demo: 0, sol: 0, ackStream: false, ackGame: false }),
        follows: [],
        positions: [],
        streams: s.streams.map(st => ({
          ...st,
          markets: st.markets.map(m => ({ ...m, position: undefined, liquidity: undefined })),
        })),
      };
    case "stale":
      // Jupiter prices stopped 12 s ago on live and held Games.
      return { ...s, slate: s.slate.map(g => ({ ...g, pricesAt: NOW - 12 })) };
    case "crank-late":
      // The Crank has been silent for 700 s: both closed markets are past their lookback with no result.
      return {
        ...s,
        now: NOW + 700,
        slate: s.slate.map(g => ({ ...g, pricesAt: NOW + 699 })),
        streams: s.streams.map(st => ({
          ...st,
          markets: st.markets.map(m => ({ ...m, outcome: undefined })),
        })),
      };
    case "readonly":
      return { ...s, region: "readonly" };
    case "blocked":
      return { ...s, region: "blocked" };
    case "no-devnet":
      return { ...s, wallet: wallet({ via: "wallet", noDevnet: true }) };
    default:
      return s;
  }
}
