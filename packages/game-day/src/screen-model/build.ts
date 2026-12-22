/**
 * The screen model: `buildScreen(snapshot, ui)` is a pure function from a snapshot of sources and
 * the UI state to the view. No I/O, no clock reads (the clock is `snapshot.now`), no React.
 */
import {
  GAME_MIN_USD,
  STREAM_MIN_USD,
  type GameState,
  type MarketState,
  type StreamState,
  exposure,
  gamePosValue,
  gameSettled,
  gameStates,
  heldPairs,
  marketSettled,
  previewGame,
  previewStream,
  sideCents,
  streamPosValue,
  streamPositions,
  streamClaimable,
  crankStale,
  streamStates,
  totals,
} from "./derive";
import { gameShareOptions, streamShareOptions } from "~/share/options";
import { REHEARSAL } from "~/streams/rehearsal";
import { clockLabel, cents, shortKey, pairsText, quantity, signedMoney, untilLabel, usd } from "./format";
import {
  followedKey,
  followedTeams,
  followKeyFor,
  followsTeam,
  isFollowedGame,
  searchTeams,
} from "./follows";
import type { LiveStreamSource, ReportSource, Result, Side, Snapshot, StreamMarketSource, StreamSource } from "./types";
import { type Action, tradeOutdated, type UiState } from "./ui";
import type {
  Chip,
  DetailView,
  DiscoverView,
  ExposureLineView,
  GameCardView,
  GamesView,
  HeaderView,
  MarketCardView,
  PlayerView,
  PositionRowView,
  PositionsView,
  ReportView,
  ScreenView,
  StreamsView,
  Target,
  TicketView,
} from "./views";

/** League chip order for the leagues we know; any other league on the Slate follows. */
export const LEAGUES = ["Premier League", "Champions League", "La Liga", "Serie A", "Bundesliga"];

const leagueChips = (games: GameState[]): string[] => {
  const present = [...new Set(games.map(g => g.src.league))];
  const rank = (l: string) => (LEAGUES.includes(l) ? LEAGUES.indexOf(l) : LEAGUES.length);
  return present.sort((a, b) => rank(a) - rank(b));
};

const resultLabel = (g: GameState, r: Result): string => (r === "draw" ? "Draw" : r === "home" ? g.src.home : g.src.away);
const gameName = (g: GameState): string =>
  `${g.src.home} ${g.status === "upcoming" ? "v" : `${g.src.score[0]}–${g.src.score[1]}`} ${g.src.away}`;
const forkMarket = (snap: Snapshot): boolean => snap.streamMarketMode !== undefined;
const unknownMoney = { text: "--", tone: "flat" } as const;
const forkPreview = (snap: Snapshot): boolean => snap.streamMarketMode === "fork-preview";
const demoTradesUnavailable = (snap: Snapshot): boolean =>
  snap.liveDemoTrades === "unavailable" || snap.liveDemoTrades === "sponsor-unavailable";
/**
 * The pairs a Trader can redeem now: both sides held on a Predict market that is past its end pin with no result.
 * Once there is a result, a claim pays everything.
 */
const redeemable = (snap: Snapshot, m: MarketState) =>
  m.status === "closed" && m.lookbackLeft === 0 && !forkMarket(snap) && !demoTradesUnavailable(snap) ? heldPairs(m.src) : null;
/** What a Trader can do with a position before its market has a result: sell while it trades, redeem pairs once it has ended. */
const unsettledAction = (snap: Snapshot, m: MarketState, side: Side): { label: "Sell" | "Redeem"; intent: Action } | undefined =>
  m.status === "trading"
    ? { label: "Sell", intent: { type: "open-market", id: m.id, side, mode: "sell" } }
    : redeemable(snap, m)
      ? { label: "Redeem", intent: { type: "open-market", id: m.id } }
      : undefined;
const streamDemoTag = (snap: Snapshot): string => forkMarket(snap) ? "" : " · Demo";
/** Marks a synthetic Streamer's market wherever it is listed in one line. */
const rehearsalTag = (s: StreamSource): string => s.synthetic ? ` · ${REHEARSAL.label}` : "";
const isFollowed = (follows: string[], g: GameState): boolean => isFollowedGame(follows, g.src);

/* ---------- chips and labels ---------- */

function gameChip(g: GameState): Chip {
  switch (g.status) {
    case "live": {
      const m = g.src.minute;
      return { label: `Live ${m > 90 ? `90+${m - 90}` : m}'`, tone: "live" };
    }
    case "awaiting":
      return { label: "Full time · awaiting Polymarket", tone: "warn" };
    case "claimable":
      return { label: "Claimable", tone: "win" };
    case "done":
      return { label: "Full time", tone: "ink" };
    default:
      return { label: `Kickoff in ${untilLabel(g.kickoffIn)}`, tone: "ink" };
  }
}

function marketChip(m: MarketState): Chip {
  if (m.openingPaused) return { label: "Opening paused", tone: "warn" };
  if (m.status === "opens") return { label: m.opensIn ? `Opens in ${untilLabel(m.opensIn)}` : "Waiting for opening Reading", tone: "ink" };
  if (m.status === "trading")
    return { label: `Cutoff in ${untilLabel(m.closesIn)}`, tone: m.closesIn < 60 ? "warn" : "live" };
  if (m.status === "closed") {
    if (m.late) return { label: `Late by ${clockLabel(m.lateFor)}`, tone: "warn" };
    if (m.lookbackLeft > 0 && m.reading)
      return { label: `Closed, reading ${m.reading.samples} of ${m.reading.needed} Samples`, tone: "ink" };
    return { label: m.lookbackLeft > 0 ? "Closed, reading" : "Resolving", tone: m.lookbackLeft > 0 ? "ink" : "warn" };
  }
  if (m.status === "split") return { label: "Split, 50¢ a share", tone: "ink" };
  return { label: m.status === "yes" ? "Settled YES" : "Settled NO", tone: m.status === "yes" ? "win" : "lose" };
}

/* ---------- Positions tab ---------- */

type Row = PositionRowView & { at: number };

function gameWhen(g: GameState): { at: number; text: string } {
  if (g.status === "live") {
    const m = g.src.minute;
    return { at: Math.max(0, 90 - m) * 60, text: m >= 90 ? "Live, stoppage time" : `Live ${m}'` };
  }
  if (g.status === "awaiting") return { at: g.awaitingLeft, text: "Full time, waiting for Polymarket" };
  if (g.status === "claimable") return { at: -1, text: "Settled" };
  return { at: g.kickoffIn, text: `Kicks off in ${untilLabel(g.kickoffIn)}` };
}

function buildRows(snap: Snapshot, games: GameState[], streams: StreamState[]): Row[] {
  const rows: Row[] = [];
  for (const g of games) {
    if (g.held.length === 0) continue;
    const w0 = gameWhen(g);
    if (g.settledHeld.length > 0) {
      const v = g.settledHeld.reduce((a, p) => a + gamePosValue(g, p), 0);
      const cost = g.settledHeld.reduce((a, p) => a + p.cost, 0);
      rows.push({
        key: g.id,
        at: -1,
        dot: v > 0 ? "claim" : "idle",
        demo: false,
        title: gameName(g),
        sub: `${g.settledHeld.length} position${g.settledHeld.length > 1 ? "s" : ""} · ${v > 0 ? "Won" : "Lost"}`,
        value: usd(v),
        pl: signedMoney(v - cost),
        action: {
          label: v > 0 ? "Claim" : "Clear",
          kind: v > 0 ? "claim" : "sell",
          disabled: !!gamesClosed(snap),
          ...(gamesClosed(snap) ? { disabledReason: "Jupiter claims this for you within 24 hours" } : {}),
          intent: { type: "claim-game", gameId: g.id },
        },
        open: { kind: "game", id: g.id },
      });
    }
    for (const p of g.held) {
      if (g.outcomeOf(p)) continue; // in the claim row above
      const w = g.status === "claimable" ? { at: g.awaitingLeft, text: "Full time, waiting for Polymarket" } : w0;
      // Once the match is over the market is closed: nothing to sell until Polymarket reports.
      const canSell = (g.src.phase === "scheduled" || g.src.phase === "inplay") && !gamesClosed(snap);
      const v = gamePosValue(g, p);
      const prices = g.src.prices;
      rows.push({
        key: p.id,
        at: w.at,
        dot: w.at < 120 ? "soon" : "idle",
        demo: false,
        title: p.label,
        side: p.side,
        sub: `${gameName(g)} · ${w.text}${g.status === "live" ? ` · ${prices.home}/${prices.draw}/${prices.away}¢` : ""}${g.stale ? ` · price as of ${clockLabel(g.priceAge)}` : ""}`,
        value: usd(v),
        pl: signedMoney(v - p.cost),
        action: canSell
          ? {
              label: "Sell",
              kind: "sell",
              disabled: g.noBuy,
              disabledReason: g.noBuy ? "Price too old to sell" : undefined,
              intent: { type: "sell-game-position", gameId: g.id, positionId: p.id },
            }
          : undefined,
        open: { kind: "game", id: g.id },
      });
    }
  }
  for (const s of streams)
    for (const m of s.markets) for (const pos of streamPositions(m.src)) {
      const settled = marketSettled(m);
      const v = streamPosValue(m, pos);
      const unsettled = unsettledAction(snap, m, pos.side);
      const at =
        m.status === "trading" ? m.closesIn : m.status === "opens" ? m.opensIn : m.status === "closed" ? m.lookbackLeft : -1;
      rows.push({
        key: m.src.positions ? `${m.id}:${pos.side}` : m.id,
        at,
        dot: settled ? (v > 0 ? "claim" : "idle") : at < 120 ? "soon" : "idle",
        demo: !forkMarket(snap),
        title: `${s.src.coin} ${m.src.title}`,
        side: pos.side,
        sub: `${marketChip(m).label}${rehearsalTag(s.src)}`,
        value: usd(v),
        pl: snap.streamMarketMode === "fork-local" || pos.cost === null ? unknownMoney : signedMoney(v - pos.cost),
        action: forkPreview(snap) || demoTradesUnavailable(snap) || (settled && m.src.positions && !streamClaimable(m, pos)) ? undefined : settled
          ? { label: v > 0 ? "Claim" : "Clear", kind: v > 0 ? "claim" : "sell", disabled: false, intent: { type: "claim-market", marketId: m.id } }
          : unsettled && { ...unsettled, kind: "sell", disabled: false },
        open: { kind: "market", id: m.id },
      });
    }
  return rows.sort((a, b) => a.at - b.at);
}

/** Games the rail may suggest: open, not held. A Game never appears twice. */
const railable = (g: GameState): boolean => g.held.length === 0 && g.status !== "done" && g.status !== "claimable";

type RailEntry = { key: string; title: string; sub: string; open: Target };

/**
 * The discovery rail, at most 5, from five sources in this order: a live Stream on a coin the
 * Trader has traded; today's Games of their Follows not yet held; a followed Team's next match;
 * Jupiter's suggestions kept to the Slate; the Slate's top Games by volume. Never a held Game, never twice.
 */
function buildRail(snap: Snapshot, games: GameState[], streams: StreamState[]): RailEntry[] {
  const out: RailEntry[] = [];
  const add = (e: RailEntry) => {
    if (out.length < RAIL_MAX && !out.some(x => x.key === e.key)) out.push(e);
  };
  const game = (g: GameState, sub: string): RailEntry => ({
    key: g.id,
    title: `${g.src.home} v ${g.src.away}`,
    sub,
    open: { kind: "game", id: g.id },
  });
  // 1. a live Stream on a coin the Trader has traded
  for (const s of streams) {
    if (!s.markets.some(m => streamPositions(m.src).length)) continue;
    const m = s.markets.find(x => (x.status === "trading" || x.status === "opens") && !streamPositions(x.src).length);
    if (m) add({ key: m.id, title: `${s.src.coin} ${m.src.title}`, sub: `${marketStateText(m)} · a coin you've traded${streamDemoTag(snap)}${rehearsalTag(s.src)}`, open: { kind: "market", id: m.id } });
  }
  // 2. today's Games of the Trader's Follows
  const today = games
    .filter(g => railable(g) && isFollowed(snap.follows, g) && g.kickoffIn < 86_400)
    .sort((a, b) => Number(b.status === "live") - Number(a.status === "live") || a.kickoffIn - b.kickoffIn);
  for (const g of today) add(game(g, railWhy(snap, g)));
  // 3. a followed Team's next match
  for (const t of followedTeams(snap)) {
    const next = games
      .filter(g => railable(g) && g.status === "upcoming" && !out.some(x => x.key === g.id) && (followedKey([t.key], g.src, "home") || followedKey([t.key], g.src, "away")))
      .sort((a, b) => a.kickoffIn - b.kickoffIn)[0];
    if (next) add(game(next, `Next up for ${t.name}`));
  }
  // 4. Jupiter's suggestions, kept to the Slate
  for (const id of snap.suggested ?? []) {
    const g = games.find(x => x.id === id);
    if (g && railable(g)) add(game(g, "Suggested by Jupiter"));
  }
  // 5. the top Games by volume
  for (const g of [...games].sort((a, b) => b.src.volume - a.src.volume)) if (railable(g)) add(game(g, "Top of the Slate by volume"));
  return out;
}

const RAIL_MAX = 5;

/** The chip text a Stream market shows in a list, without the Demo tag. */
const marketStateText = (m: MarketState): string =>
  m.status === "trading" ? `${cents(m.src.chance)} · ${untilLabel(m.closesIn)} left` : marketChip(m).label;

function railWhy(snap: Snapshot, g: GameState): string {
  const { home, away, league } = g.src;
  const team = followsTeam(snap.follows, g.src);
  if (!team) return `Today in ${league}, which you follow`;
  const side = followedKey(snap.follows, g.src, "home") ? home : away;
  return `Today, ${side} (followed)`;
}

function exposureLine(title: string, demo: boolean, l: { value: number; maxWin: number; maxLoss: number }): ExposureLineView {
  return { title, demo, ifSoldNow: usd(l.value), mostWin: usd(l.maxWin, true), mostLose: usd(-l.maxLoss) };
}

function buildPositions(snap: Snapshot, ui: UiState, games: GameState[], streams: StreamState[]): PositionsView {
  const rows = buildRows(snap, games, streams);
  const claim = rows.filter(r => r.dot === "claim");
  const next = rows.filter(r => r.dot !== "claim");
  const strip = ({ at: _at, ...r }: Row): PositionRowView => r;

  const base = exposure(games, streams);
  const ex = exposure(games, streams, ui.whatIf);
  const whatIfActive = Object.values(ui.whatIf).some(Boolean);
  const delta = ex.real.value - base.real.value;

  const railEntries = buildRail(snap, games, streams);
  const inRail = new Set(railEntries.map(r => r.key));
  const heldMarketIds = new Set(streams.flatMap(s => s.markets.filter(m => streamPositions(m.src).length).map(m => m.id)));
  const find: PositionsView["find"] = [
    ...railEntries.map(r => ({ ...r, rail: true })),
    ...streams.flatMap(s =>
      s.markets
        .filter(m => (m.status === "trading" || m.status === "opens") && !heldMarketIds.has(m.id) && !inRail.has(m.id))
        .map(m => ({
          key: m.id,
          title: `${s.src.coin} ${m.src.title}`,
          sub: `${marketStateText(m)}${streamDemoTag(snap)}${rehearsalTag(s.src)}`,
          open: { kind: "market", id: m.id } as const,
        })),
    ),
  ];

  const whatIfGames = games
    .filter(g => g.held.length > 0 && !gameSettled(g) && g.status !== "awaiting" && g.held.some(p => p.kind === "result"))
    .map(g => ({
      gameId: g.id,
      title: `${g.src.home} v ${g.src.away}`,
      options: (["home", "draw", "away"] as Result[]).map(r => ({
        result: r,
        label: resultLabel(g, r),
        selected: ui.whatIf[g.id] === r,
      })),
    }));

  const isFork = forkMarket(snap);
  const vault = isFork ? snap.liquidityVault : undefined;
  const liquidity = isFork ? [] : streams.flatMap(s =>
    s.markets
      .filter(m => m.src.liquidity)
      .map(m => ({
        key: m.id,
        title: `${s.src.coin} ${m.src.title}`,
        sub: `${m.src.liquidity!.sharePct}% of the pool, you seeded ${usd(m.src.liquidity!.deposit)}`,
        state: marketSettled(m) ? ("Withdraw" as const) : ("locked" as const),
        open: { kind: "market", id: m.id } as const,
      })),
  );

  return {
    claim: claim.map(strip),
    next: next.map(strip),
    claimNote: claim.some(r => r.open.kind === "game") ? AUTO_CLAIM_NOTE : null,
    emptyText: next.length === 0 ? (claim.length ? "Nothing else open." : "Nothing held yet. Pick a market below.") : null,
    find,
    panel: ui.panel,
    whatIfLabel: whatIfActive ? "What if (on)" : "What if…",
    whatIfNote:
      whatIfActive && ui.panel !== "details"
        ? `What if is on: your Games would be worth ${usd(ex.real.value)} (${usd(delta, true)}).`
        : null,
    whatIfGames,
    exposure: {
      real: snap.streamMarketMode === "fork-local" ? { title: "USDC", demo: false, ifSoldNow: usd(ex.demo.value), mostWin: "--", mostLose: "--" } : isFork ? exposureLine("USDC", false, {
        value: ex.real.value + ex.demo.value,
        maxWin: ex.real.maxWin + ex.demo.maxWin,
        maxLoss: ex.real.maxLoss + ex.demo.maxLoss,
      }) : exposureLine("USDC · Games", false, ex.real),
      demo: isFork ? null : exposureLine("Demo USDC · Streams", true, ex.demo),
      whatIfText: whatIfActive
        ? `If those results happen, your Games are worth ${usd(ex.real.value)} (${usd(delta, true)} vs now). Streams don't change.`
        : null,
    },
    liquidity,
    liquidityVault: vault ? {
      rows: [
        { label: "Shares", value: vault.shares.toLocaleString("en-US", { maximumFractionDigits: 6 }) },
        { label: "Last-epoch value", value: usd(vault.lastEpochValue) },
        { label: "Estimated value now", value: usd(vault.estimatedValue) },
        { label: "Fees today", value: vault.feesToday === null ? "Unavailable" : usd(vault.feesToday) },
        { label: "Amount at risk", value: usd(vault.atRisk) },
      ],
      queued: vault.queued.map(a => a.kind === "deposit"
        ? `Deposit ${usd(a.amount)} · executes after today's markets settle`
        : `Withdraw ${a.amount.toLocaleString("en-US", { maximumFractionDigits: 6 })} shares · executes after today's markets settle`),
    } : null,
  };
}

/* ---------- Games tab ---------- */

export const SCORE_NOTE = "Score via Jupiter from Polymarket, may be delayed";

function gameCard(snap: Snapshot, ui: UiState, g: GameState, tile: boolean): GameCardView {
  const settled = gameSettled(g) || g.status === "awaiting";
  const held = g.held.length > 0;
  const followed = followedKey(snap.follows, g.src, "home") !== null || followedKey(snap.follows, g.src, "away") !== null;
  const key = followKeyFor(g.src, "home");
  const expanded = !tile && ui.expanded.includes(g.id);
  return {
    id: g.id,
    league: g.src.league,
    chip: gameChip(g),
    held,
    home: g.src.home,
    away: g.src.away,
    mid: g.status === "upcoming" ? "v" : `${g.src.score[0]}–${g.src.score[1]}`,
    prices:
      g.status === "done"
        ? null
        : (["home", "draw", "away"] as Result[]).map(r => {
            const won = settled && g.src.result === r;
            return {
              result: r,
              label: r === "home" ? "Home" : r === "away" ? "Away" : "Draw",
              price: settled && !won ? "0¢" : cents(g.src.prices[r]),
              won,
            };
          }),
    dimmed: g.stale && g.status !== "claimable" && g.status !== "done",
    priceNote: g.stale && g.status !== "claimable" && g.status !== "done" ? `as of ${clockLabel(g.priceAge)}` : null,
    scoreNote: g.status === "upcoming" ? null : SCORE_NOTE,
    claim: g.settledHeld.length > 0 ? `Claim ${usd(g.settledHeld.reduce((a, p) => a + gamePosValue(g, p), 0))}` : null,
    followLabel: snap.follows.includes(key) || snap.follows.includes(g.src.home) ? `Following ${g.src.home}` : `Follow ${g.src.home}`,
    followed,
    followKey: key,
    display: tile ? "tile" : "row",
    expanded,
    line: `${gameName(g)} · ${gameWhen(g).text}`,
  };
}

/** Live (and waiting for Polymarket) Games sort before the rest. */
const isLiveish = (g: GameState): boolean => g.status === "live" || g.status === "awaiting";
const FIRST_SCREEN_GAMES = 6;

/** Nothing followed and nothing held: the first screen. */
const isNewTrader = (snap: Snapshot): boolean =>
  snap.follows.length === 0 && snap.positions.length === 0 && !snap.streams.some(s => s.markets.some(m => streamPositions(m).length));

/** The Slate's top Games by volume, live first. Open Games only. */
const topGames = (games: GameState[]): GameState[] =>
  games
    .filter(railable)
    .sort((a, b) => Number(isLiveish(b)) - Number(isLiveish(a)) || b.src.volume - a.src.volume || a.id.localeCompare(b.id));

function buildGames(snap: Snapshot, ui: UiState, games: GameState[]): GamesView {
  const list = games.filter(g => ui.league === "All" || g.src.league === ui.league);
  const used = new Set<string>();
  const section = (heading: string, picked: GameState[], tile: (g: GameState) => boolean, collapsed = false) => {
    picked.forEach(g => used.add(g.id));
    return { heading, ...(collapsed ? { collapsed } : {}), cards: picked.map(g => gameCard(snap, ui, g, tile(g))) };
  };
  const byKickoff = (a: GameState, b: GameState) => a.kickoffIn - b.kickoffIn || b.src.volume - a.src.volume;
  const heldFirst = (a: GameState, b: GameState) =>
    Number(b.held.length > 0) - Number(a.held.length > 0) ||
    Number(b.status === "live") - Number(a.status === "live") ||
    byKickoff(a, b);
  const mine = (g: GameState) => g.held.length > 0 || isFollowed(snap.follows, g);
  const isHeld = (g: GameState) => g.held.length > 0;
  const sections: GamesView["sections"] = [];

  if (isNewTrader(snap)) {
    const top = topGames(list);
    sections.push(section("Top Games", top.slice(0, FIRST_SCREEN_GAMES), () => true));
    sections.push(section("More on the Slate", top.slice(FIRST_SCREEN_GAMES), () => false, true));
    sections.push(section("Finished", list.filter(g => g.status === "done" || g.status === "claimable").sort(byKickoff), () => false, true));
  } else {
    sections.push(section("Live now", list.filter(g => isLiveish(g) && mine(g)).sort(heldFirst), isHeld));
    sections.push(section("Later today", list.filter(g => g.status === "upcoming" && mine(g)).sort(byKickoff), isHeld));
    sections.push(section("Ready to claim", list.filter(g => g.status === "claimable").sort(byKickoff), () => true));
    sections.push(section("Finished", list.filter(g => g.status === "done").sort(byKickoff), () => false, true));
    sections.push(section("More on the Slate", topGames(list.filter(g => !used.has(g.id))), () => false, true));
  }
  return {
    leagues: ["All", ...leagueChips(games)].map(label => ({ label, selected: label === ui.league })),
    sections: sections.filter(x => x.cards.length > 0),
    footnote: "Polymarket markets via Jupiter (beta), settled by Polymarket.",
  };
}

function buildDiscover(snap: Snapshot, ui: UiState, games: GameState[], streams: StreamState[]): DiscoverView {
  const newTrader = isNewTrader(snap);
  const followed = (k: string, name: string) => snap.follows.includes(k) || snap.follows.includes(name);
  return {
    newTrader,
    leagues: leagueChips(games).map(name => ({ name, followed: snap.follows.includes(name) })),
    query: ui.teamQuery,
    search: searchTeams(snap.teams ?? [], ui.teamQuery).map(t => ({
      key: t.slug,
      name: t.name,
      followed: followed(t.slug, t.name),
      leagues: t.leagues.length,
    })),
    topGames: newTrader ? topGames(games).slice(0, FIRST_SCREEN_GAMES).map(g => gameCard(snap, ui, g, true)) : [],
    liveStreams: newTrader
      ? streams.flatMap(({ src, markets }) => src.synthetic ? [] : [{
          id: src.id,
          coin: src.coin,
          streamer: src.streamer,
          platform: src.platform,
          viewers: viewersText(src),
          markets: markets.filter(m => m.status === "trading" || m.status === "opens").length,
        }])
      : [],
  };
}

/* ---------- Streams tab ---------- */

/** Sample progress while the closing Reading's lookback runs. */
function sampleLine(m: MarketState): string | null {
  if (m.status !== "closed" || m.lookbackLeft <= 0 || !m.reading) return null;
  const { samples, needed, slices } = m.reading;
  return `Samples ${samples} / ≥${needed}${slices ? ` · slices ${slices.filled}/${slices.total}` : ""}`;
}

const viewersText = (s: LiveStreamSource): string => `${s.viewers.toLocaleString("en-US")} watching`;

function holdNote(s: LiveStreamSource): string | null {
  const h = s.holdings;
  if (h) return `Streamer holds ${h.streamerPct}% of supply · creator ${h.creatorPct === null ? "unknown" : `holds ${h.creatorPct}%`}`;
  if (s.holdPct !== undefined) return `Streamer holds ${s.holdPct}% of supply. Above-cap markets open as a pair, never one side.`;
  return null;
}

function playerView(s: LiveStreamSource): PlayerView {
  const p = s.player;
  if (!p) return { kind: "placeholder", label: `${s.platform} player (placeholder)` };
  if (p.kind === "embed") return { kind: "embed", src: p.src, title: `${p.platform} player` };
  return { kind: "link", href: p.href, label: p.label, ...(p.thumbnail ? { thumbnail: p.thumbnail } : {}) };
}

function streamerPositionText(m: MarketState): string | null {
  const p = m.src.streamerPosition;
  if (p === undefined) return null;
  return p === null ? "Streamer holds nothing here" : `Streamer holds ${p.side} · ${p.shares} shares`;
}

function marketCard(m: MarketState, snap: Snapshot): MarketCardView {
  const mode = snap.streamMarketMode;
  const settled = marketSettled(m);
  const trade = m.status === "trading";
  const held = streamPositions(m.src);
  const pos = held[0];
  const v = pos ? streamPosValue(m, pos) : 0;
  const c = m.src.chance;
  let note: string | null = null;
  if (m.status === "opens") note = "Trading starts when the opening Reading closes. Opens at 50¢.";
  else if (m.status === "closed") note = "Closed. Our crank is recording the closing Reading.";
  else if (m.status === "split") note = `${m.src.splitWhy === "tie" ? "A tie" : "Too few Samples"}, so every share pays 50¢.`;
  else if (settled) note = `Resolved ${m.status.toUpperCase()} from the closing Reading.`;
  return {
    id: m.id,
    title: m.src.title,
    state: marketChip(m),
    chance: !settled && m.status !== "opens" ? cents(c) : null,
    history: settled ? [] : m.src.history,
    note,
    sampleLine: sampleLine(m),
    streamerPosition: streamerPositionText(m),
    buttons: trade
      ? [
          { side: "YES", label: `Yes ${cents(c)}` },
          { side: "NO", label: `No ${cents(100 - c)}` },
        ]
      : null,
    position: pos
      ? {
          text: `You hold ${held.map(p => `${p.side} · ${usd(streamPosValue(m, p))}`).join(" / ")}`,
          pl: mode === "fork-local" || pos.cost === null ? unknownMoney : signedMoney(v - pos.cost),
          action: mode === "fork-preview" ? null : settled
            ? held.some(p => streamClaimable(m, p)) ? { label: "Claim", intent: { type: "claim-market", marketId: m.id } } : null
            : unsettledAction(snap, m, pos.side) ?? null,
        }
      : null,
  };
}

function buildStreams(snap: Snapshot, ui: UiState, streams: StreamState[]): StreamsView {
  const sel = streams.find(s => s.src.id === ui.streamId) ?? streams[0];
  /** Null for a synthetic Streamer, which has no broadcast to describe. */
  const live = !sel || sel.src.synthetic ? null : sel.src;
  const nextClose = sel?.markets.filter(m => m.status === "trading").sort((a, b) => a.closesIn - b.closesIn)[0];
  return {
    forkPreview: forkMarket(snap),
    tabs: streams.map(s => ({
      id: s.src.id,
      coin: s.src.coin,
      held: s.markets.some(m => streamPositions(m.src).length),
      selected: s === sel,
      rehearsal: s.src.synthetic === true,
    })),
    stream: sel
      ? {
          id: sel.src.id,
          coin: sel.src.coin,
          rehearsal: live ? null : REHEARSAL,
          byline: live ? `${live.coin} · ${live.streamer} on ${live.platform}` : sel.src.coin,
          nextClose: nextClose ? `next market closes in ${untilLabel(nextClose.closesIn)}` : null,
          holdNote: live && holdNote(live),
          holdBadge: live?.holdings?.knownWalletsOnly ? "known wallets only" : null,
          player: live && playerView(live),
          unavailable: (sel.src.notOffered ?? []).map(
            n => `${n.template === "mcap" ? "Above a market cap" : "Up or down"}: ${n.reason === "liquidity" ? "Not enough liquidity" : "not available for this coin"}`,
          ),
          platform: live && live.platform,
          viewers: live && viewersText(live),
          markets: sel.markets.map(m => marketCard(m, snap)),
        }
      : null,
  };
}

/* ---------- detail panel and ticket ---------- */

type TicketInput = {
  snap: Snapshot;
  ui: UiState;
  isGame: boolean;
  mode: "buy" | "sell";
  side: Side;
  priceCents: number;
  outcome: string;
  tradable: boolean;
  heldValue: number;
  heldUnits: number;
  heldCost: number;
  gameStale?: GameState;
  streamFeeBps?: number;
};

/** Shown once before the first Stream trade. Phase 1 trades Predict, a third party's unaudited pm-AMM, on devnet. */
export const PREDICT_DISCLOSURE = {
  title: "Before your first Stream trade",
  points: [
    "Stream markets run on Predict, an open-source pm-AMM that we did not write and that is not audited. This is a demo on Solana devnet.",
    "Demo USDC has no value and cannot be withdrawn. Nothing you win here is real money.",
    "Our crank is the resolver. It creates each market, seeds it, and reports the result from two Readings of the coin's price. Predict has no way to check the result. Every Reading is public, so anyone can check ours.",
    "Anyone can add liquidity before our crank seeds the market, so the opening chance can differ from 50¢. If that happens we leave it as it is.",
    "A tie, or a Reading with too few Samples, ends in a Split: every share pays 50¢. Our crank tops YES holders up to that.",
    "If a market is never resolved, the only way out is pair redemption: 1 YES + 1 NO redeems for $1.",
  ],
};

/** Why Games are view-only for this Trader, if they are: the region tier, or the wallet on the OFAC list. */
const gamesClosed = (snap: Snapshot): "region" | "wallet" | null =>
  snap.region !== "full" ? "region" : snap.wallet.ofac ? "wallet" : null;
const closedLine = (why: "region" | "wallet") => (why === "wallet" ? "Games aren't available for this wallet" : "Games aren't available in your region");

const GAME_AMOUNTS = [5, 10, 25, 100];
const STREAM_AMOUNTS = [5, 10, 50, 250];

function buildTicket(i: TicketInput): TicketView {
  const { snap, ui, isGame, mode, side } = i;
  const w = snap.wallet;
  const isFork = !isGame && forkMarket(snap);
  const available = isGame || isFork ? w.usdc : w.demo;
  const feeSol = isGame ? w.sol : 0;
  const feeRate = (isFork ? i.streamFeeBps ?? 500 : 200) / 10_000;
  const feeLabel = `Fee ${feeRate * 100}%`;
  const amountText = ui.amountText ?? (isGame ? "10" : "5");
  const amount = Number(amountText) || 0;
  const slip = ui.slippagePct;
  const unit = isGame ? "contracts" : "shares";
  const min = isGame ? GAME_MIN_USD : STREAM_MIN_USD;
  const stale = i.gameStale?.noBuy ?? false;
  const staleMsg = i.gameStale ? `Price is ${i.gameStale.priceAge}s old, waiting for Jupiter` : "";
  // Streams can't move the chance past 10-90c; a large buy fails the simulation.
  const tooBig = !isGame && amount > 200;
  const sellValue = i.heldValue * (isGame ? 1 : 1 - feeRate);

  let networkFee: string | undefined;
  if (isFork) networkFee = snap.streamMarketMode === "fork-local" ? "$0.01 test USDC" : "Paid in USDC through Kora";
  else if (isGame && mode === "buy") networkFee = "about 0.00001 SOL, you pay";
  else if (!isGame && snap.liveDemoTrades === "configured") networkFee = "Sponsored in the demo";
  else if (!isGame && mode === "buy" && !demoTradesUnavailable(snap)) networkFee = "Free in the demo";
  const networkFeeRows = networkFee ? [{ label: "Network fee", value: networkFee }] : [];

  const pv = isGame ? previewGame(i.priceCents, amount, slip / 100) : previewStream(side === "YES" ? i.priceCents : 100 - i.priceCents, side, amount, slip / 100, feeRate);
  const rows: TicketView["rows"] = [];
  let previewError: string | null = null;
  if (tooBig && mode === "buy") {
    previewError =
      "This would push the chance past the 10¢–90¢ limit. We won't ask your wallet to sign. Try a smaller amount.";
  } else if (mode === "sell") {
    rows.push(
      { label: "You hold", value: `${i.heldUnits.toFixed(1)} ${unit}${snap.streamMarketMode === "fork-local" || (!isGame && snap.liveDemoTrades) ? "" : `, paid ${usd(i.heldCost)}`}` },
      { label: "You receive about", value: usd(sellValue) },
      { label: "Profit or loss", value: snap.streamMarketMode === "fork-local" || (!isGame && snap.liveDemoTrades) ? "Cost basis unavailable" : usd(sellValue - i.heldCost, true) },
    );
    if (!isGame) rows.push({ label: feeLabel, value: usd(i.heldValue * feeRate) });
    rows.push(...networkFeeRows);
  } else {
    rows.push(
      { label: "You get about", value: `${pv.out.toFixed(1)} ${unit}` },
      { label: "Average price", value: `${cents(pv.avg)} (${(pv.avg - i.priceCents).toFixed(1)}¢ above the quote)` },
    );
    if (!isGame) rows.push({ label: feeLabel, value: usd(pv.fee) });
    rows.push(
      { label: "Least you'll accept", value: `${pv.minOut.toFixed(1)} ${unit}` },
      {
        label: isGame ? `If ${i.outcome} ${side === "YES" ? "wins" : "doesn't win"}` : `If ${side} wins`,
        value: `${usd(pv.payout)} (${usd(pv.payout - amount, true)})`,
      },
      { label: "If it loses", value: usd(-amount) },
      ...networkFeeRows,
      ...(isGame ? [{ label: "What was checked", value: "Only your deposit. The fill happens on Polymarket." }] : []),
    );
  }

  type Button = TicketView["button"];
  const none = (label: string, note: string | null = null): Button => ({ label, kind: "none", disabled: true, note });
  let button: Button;
  if (!isGame && forkPreview(snap)) button = none("Stream trading unavailable", "This is a preview. Real-money launch is pending.");
  else if (!isGame && demoTradesUnavailable(snap))
    button = none(snap.liveDemoTrades === "sponsor-unavailable" ? "Demo fee sponsorship unavailable" : "Demo trading unavailable");
  else if (!isGame && snap.liveDemoTrades && w.noDevnet && w.signedIn) button = none("Your wallet doesn't support the demo network");
  else if (!isGame && snap.liveDemoTrades && mode === "sell" && !w.ackStream)
    button = { label: "I understand, continue", kind: "first-trade", disabled: false, note: null };
  else if (mode === "sell") {
    button = stale
      ? none(staleMsg)
      : { label: `Sell for about ${usd(sellValue)}`, kind: "sell", disabled: i.heldValue <= 0, note: null };
  } else if (!i.tradable) button = none("Trading is closed");
  else if (isGame && gamesClosed(snap))
    button = none(closedLine(gamesClosed(snap)!), "You can still see prices, the score and any position you hold.");
  else if (!isGame && w.noDevnet && w.signedIn)
    button = none("Your wallet doesn't support the demo network", "Sign in with email to use the embedded wallet.");
  else if (!w.signedIn) button = { label: "Sign in to trade", kind: "sign-in", disabled: false, note: null };
  else if (available === null || feeSol === null) button = none(w.balancesPending ? "Loading balances…" : "Balances unavailable");
  else if (isFork && available < amount + 0.01) button = none("Insufficient test USDC for the order and network fee");
  else if (!isGame && !isFork && available < amount) button = { label: "Get demo USDC", kind: "faucet", disabled: false, note: null };
  else if (isGame && (available < amount || feeSol < 0.005))
    button = { label: "Add USDC to trade Games", kind: "deposit", disabled: false, note: null };
  else if (isGame ? !w.ackGame : !w.ackStream)
    button = { label: isGame ? "Continue" : "I understand, continue", kind: "first-trade", disabled: false, note: null };
  else if (amount < min) button = none(`Minimum ${usd(min)}`);
  else if (stale) button = none(staleMsg);
  else button = { label: `Buy ${side} · ${usd(amount)}`, kind: "buy", disabled: tooBig, note: null };

  return {
    title: `${mode === "sell" ? "Sell" : "Buy"} ${isGame ? `${i.outcome} ` : ""}${side} at ${cents(i.priceCents)}`,
    currency: isGame || isFork ? "USDC" : "Demo USDC",
    mode,
    amountText,
    quickAmounts: isGame ? GAME_AMOUNTS : STREAM_AMOUNTS,
    slippage: [1, 2, 5].map(pct => ({ pct, selected: pct === slip })),
    rows,
    minOut: mode === "buy" && !previewError ? `${pv.minOut.toFixed(1)} ${unit}` : null,
    previewError,
    warning: isGame && mode === "buy" ? "Real USDC. You can lose all of it." : null,
    disclosure: !isGame && button.kind === "first-trade" ? PREDICT_DISCLOSURE : null,
    button,
  };
}

function buildGameDetail(snap: Snapshot, ui: UiState, games: GameState[]): DetailView | null {
  const d = ui.detail;
  if (d?.kind !== "game") return null;
  const g = games.find(x => x.id === d.id);
  if (!g) return null;
  const heldResult = g.held.find(p => p.kind === "result");
  const result: Result = d.result ?? heldResult?.result ?? "home";
  const side: Side = d.side ?? (d.result ? "YES" : (heldResult?.side ?? "YES"));
  const settled = gameSettled(g);
  const price = side === "YES" ? g.src.prices[result] : 100 - g.src.prices[result];
  const matching = g.held.filter(p => p.kind === "result" && p.result === result && p.side === side);
  const tradable = g.status === "live" || g.status === "upcoming";
  const showTicket = !settled && g.status !== "awaiting";
  const total = g.settledHeld.reduce((a, p) => a + gamePosValue(g, p), 0);
  return {
    kind: "game",
    id: g.id,
    share: gameShareOptions(g, result),
    title: `${g.src.home} v ${g.src.away}`,
    league: g.src.league,
    chip: gameChip(g),
    score: { home: g.src.home, mid: g.status === "upcoming" ? "vs" : `${g.src.score[0]}–${g.src.score[1]}`, away: g.src.away },
    settleLabel: "Polymarket market via Jupiter (beta). Settled by Polymarket.",
    whoSettles: {
      title: "Who settles this?",
      body: "Polymarket decides the result, not us. Jupiter places your order on Polymarket and pays out. If Polymarket's market is disputed or voided, you wait for it.",
      worstCase: snap.streamMarketMode === "fork-local" ? "An outcome share can become worthless." : `Worst case: you lose ${usd(g.held.reduce((a, p) => a + (gameSettled(g) ? 0 : p.cost), 0) + (showTicket && d.mode === "buy" ? (Number(ui.amountText ?? "10") || 0) : 0))}, what you paid for positions here${showTicket && d.mode === "buy" ? " plus this ticket" : ""}.`,
    },
    regionNote:
      gamesClosed(snap) === "wallet"
        ? "Games aren't available for this wallet. You can see prices, the score and positions you hold."
        : gamesClosed(snap)
          ? "Games are read-only in your region. You can see prices, the score and positions you hold."
          : null,
    results:
      showTicket && d.mode === "buy"
        ? (["home", "draw", "away"] as Result[]).map(r => ({
            result: r,
            label: resultLabel(g, r),
            price: cents(g.src.prices[r]),
            selected: r === result,
          }))
        : null,
    sides:
      showTicket && d.mode === "buy"
        ? (["YES", "NO"] as Side[]).map(s => ({ side: s, selected: s === side }))
        : null,
    ticket: showTicket
      ? buildTicket({
          snap,
          ui,
          isGame: true,
          mode: d.mode,
          side,
          priceCents: price,
          outcome: resultLabel(g, result),
          tradable,
          heldValue: matching.reduce((a, p) => a + gamePosValue(g, p), 0),
          heldUnits: matching.reduce((a, p) => a + p.contracts, 0),
          heldCost: matching.reduce((a, p) => a + p.cost, 0),
          gameStale: g,
        })
      : null,
    settled: settled
      ? {
          text: g.src.result ? `Result: ${resultLabel(g, g.src.result)}.` : "Result pending.",
          claim: g.settledHeld.length > 0 ? `Claim ${usd(total)}` : null,
          note: g.settledHeld.length > 0 ? AUTO_CLAIM_NOTE : null,
        }
      : null,
    follows: (["home", "away"] as const).map(side => {
      const name = side === "home" ? g.src.home : g.src.away;
      const on = followedKey(snap.follows, g.src, side) !== null;
      return { name: followKeyFor(g.src, side), label: on ? `Following ${name}` : `Follow ${name}`, followed: on };
    }),
    more: settled
      ? games
          .filter(x => x.id !== g.id && x.status === "live")
          .sort((a, b) => b.src.volume - a.src.volume)
          .slice(0, 3)
          .map(x => ({ id: x.id, title: `${x.src.home} v ${x.src.away}`, score: `${x.src.score[0]}–${x.src.score[1]}` }))
      : [],
  };
}

const READING_RULE =
  "A Reading is the median of the Samples in the 30 seconds before its pin. YES if the end Reading is above the start Reading. A tie, or a Reading with fewer than 20 Samples or an empty 5 s slice, is a Split: every share pays 50¢.";
export const AUTO_CLAIM_NOTE = "Jupiter's keepers auto-claim a win within 24 hours, so you never lose it by not signing.";
const UNRESOLVED_NOTE = "If a market is never resolved, the only way out is pair redemption: 1 YES + 1 NO redeems for $1.";

/** 27_958_993_476 (lamports a token times 1e9) as "27.958993476 lamports a token". */
function priceText(p: bigint): string {
  const frac = (p % 1_000_000_000n).toString().padStart(9, "0");
  return `${p / 1_000_000_000n}.${frac} lamports a token`;
}
const baseUnits = (u: bigint) => Number(u) / 1_000_000;
const shareText = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} shares`.replace(/^1 shares$/, "1 share");

function buildReport(m: MarketState, ui: UiState, isFork: boolean): ReportView | null {
  const src: StreamMarketSource = m.src;
  const r: ReportSource | undefined = src.report;
  if (!r || !marketSettled(m)) return null;
  const split = m.status === "split";
  const pos = streamPositions(src)[0];
  const c = ui.checks[m.id];
  const check: ReportView["check"] =
    c === "running"
      ? { label: "Check", state: "running", message: "Rechecking the Samples…" }
      : c === undefined
        ? { label: "Check", state: "idle", message: null }
        : "error" in c
          ? { label: "Check", state: "unavailable", message: `Could not reread the Samples: ${c.error}` }
          : c.ok
          ? { label: "Check", state: "ok", message: "✓ Report matches the Readings" }
          : { label: "Check", state: "disagrees", message: `Report disagrees with Readings (${c.why})` };
  const top = isFork ? undefined : r.topUp;
  return {
    splitLabel: split ? (src.splitWhy === "tie" ? (isFork ? "Split: tie" : "Split (topped up by our crank)") : src.splitWhy === "thin" ? "Split: too few Samples" : "Split") : null,
    payLine: split
      ? `Every share pays 50¢.${pos ? ` Your ${pos.shares.toFixed(0)} ${pos.side} shares pay ${usd(pos.shares * 0.5)} ${isFork ? "USDC" : "Demo USDC"}.` : ""}`
      : null,
    links: r.readings.map(x => ({ label: x.label, href: `https://explorer.solana.com/address/${x.address}` })),
    readings: r.readings.map(x => ({
      label: x.label,
      sampleCount: `${x.sampleCount} Samples${x.thin ? " (thin)" : ""}`,
      median: priceText(x.medianPrice),
    })),
    rule: isFork && src.template === "mcap"
      ? "A Reading uses the median of the Samples in the 30 seconds before its pin. YES if the end market cap is above the threshold. An exact threshold or a thin Reading gives a Split. Each share pays 50¢."
      : READING_RULE,
    topUp:
      split && top
        ? {
            summary: `Top-up snapshot at slot ${top.slot.toLocaleString("en-US")}: ${top.holders.length} YES holders, ${usd(top.holders.reduce((t, h) => t + (h.done === false ? 0 : baseUnits(h.paid)), 0))} Demo USDC sent.`,
            holders: top.holders.map(h => `${shortKey(h.owner)}: ${shareText(baseUnits(h.shares))}, ${usd(baseUnits(h.paid))}${h.done === false ? " pending" : ""}`),
          }
        : null,
    unresolvedNote: isFork ? "Anyone can call a Split 24 hours after the closing Reading if the market is still unsettled." : UNRESOLVED_NOTE,
    check: isFork ? null : check,
  };
}

function buildMarketDetail(snap: Snapshot, ui: UiState, streams: StreamState[]): DetailView | null {
  const d = ui.detail;
  if (d?.kind !== "market") return null;
  const s = streams.find(x => x.markets.some(m => m.id === d.id));
  const m = s?.markets.find(x => x.id === d.id);
  if (!s || !m) return null;
  const held = streamPositions(m.src);
  const settled = marketSettled(m);
  const side: Side = d.side ?? held[0]?.side ?? "YES";
  const pos = held.find(position => position.side === side) ?? held[0];
  const trading = m.status === "trading";
  const isFork = forkMarket(snap);
  const title = `${s.src.coin} · ${m.src.title}`;
  const matching = pos?.side === side ? streamPosValue(m, pos) : 0;
  const v = pos ? streamPosValue(m, pos) : 0;
  const redeem = redeemable(snap, m);
  const trade = ui.trade?.marketId === m.id ? ui.trade : null;
  const outdated = trade !== null && tradeOutdated(trade, m.status);
  let note: string | null = null;
  if (m.status === "opens") note = "Trading starts after the start Reading's lookback. Up or down opens at 50¢.";
  else if (m.status === "closed") {
    const prog = m.reading ? ` ${m.reading.samples} of ${m.reading.needed} Samples.` : "";
    note = `Closed. Our crank is recording the closing Reading:${prog}`.replace(/:$/, ".");
    if (m.late)
      note += ` Late: past the lookback by ${clockLabel(m.lateFor)}. Anyone can still see the Samples; the result isn't reported yet.`;
  } else if (m.status === "split")
    note = `${m.src.splitWhy === "tie" ? "A tie" : m.src.splitWhy === "thin" ? "Too few Samples" : "Split"}, so every share pays 50¢.${isFork ? "" : " YES holders topped up by our crank."}`;
  else if (settled) note = `Resolved ${m.status.toUpperCase()} from the end Reading.`;
  return {
    kind: "market",
    id: m.id,
    title,
    share: streamShareOptions(title, m.src, s.src.synthetic),
    badges: [...(isFork ? [] : ["Demo"]), `${m.src.windowMin} min window`, ...(trading || m.status === "opens" ? [marketChip(m).label] : [])],
    chance: m.status === "opens" ? "50¢" : settled ? (m.status === "split" ? "Split" : m.status.toUpperCase()) : cents(m.src.chance),
    chanceLabel: settled ? "" : "chance YES",
    history: settled ? [] : m.src.history,
    note,
    settleLabel: isFork ? "Settled by Reading" : "Demo. Settled by our crank from Readings.",
    whoSettles: {
      title: "Who settles this?",
      body: isFork ? "The program settles from the public opening and closing Readings. Anyone can settle a market when the Readings are ready." : "Demo. Our crank reports the result from two Readings of the coin's price. Predict can't check it, so every Reading is public.",
      worstCase: snap.streamMarketMode === "fork-local" || snap.liveDemoTrades ? "An outcome share can become worthless." : `Worst case: you lose ${usd(m.src.position?.cost ?? 0)} of ${isFork ? "USDC" : "Demo USDC"}, what you paid.${isFork ? "" : " Demo USDC has no value."}`,
    },
    resolver: !isFork && m.src.resolver ? `Resolver key: ${shortKey(m.src.resolver)}` : null,
    sides: trading
      ? (["YES", "NO"] as Side[]).map(x => ({
          side: x,
          label: `${x} ${cents(sideCents(m.src.chance, x))}`,
          selected: x === side,
        }))
      : null,
    ticket: trading
      ? buildTicket({
          snap,
          ui,
          isGame: false,
          streamFeeBps: m.src.feeBps,
          mode: d.mode,
          side,
          priceCents: sideCents(m.src.chance, side),
          outcome: "",
          tradable: true,
          heldValue: matching,
          heldUnits: pos?.side === side ? pos.shares : 0,
          heldCost: pos?.side === side ? pos.cost ?? 0 : 0,
        })
      : null,
    position: pos
      ? {
          text: `Your position: ${held.map(p => `${p.side} ${p.shares.toFixed(1)} shares worth ${usd(streamPosValue(m, p))}`).join(" / ")}.`,
          claim: settled && !forkPreview(snap) && !demoTradesUnavailable(snap) && held.some(p => streamClaimable(m, p)) ? "Claim" : null,
          redeem: redeem && {
            label: `Redeem ${pairsText(redeem.pairs)}`,
            note: `1 YES + 1 NO redeems for $1.${redeem.left ? ` The ${quantity(redeem.left.shares)} ${redeem.left.side} left over stays in your account.` : ""}`,
          },
        }
      : null,
    trade: trade && !outdated ? { state: trade.state, text: trade.text } : null,
    liquidity: !isFork && m.src.liquidity
      ? `Your liquidity: ${usd(m.src.liquidity.deposit)} seeded, ${m.src.liquidity.sharePct}% of this market's pool. Returned when the market settles. Not part of Exposure.`
      : null,
    report: buildReport(m, ui, isFork),
    more: settled
      ? streams.filter(stream => !stream.src.synthetic).flatMap(stream => stream.markets
        .filter(candidate => candidate.id !== m.id && candidate.status === "trading")
        .map(candidate => ({ id: candidate.id, title: `${stream.src.coin} · ${candidate.src.title}`, price: cents(candidate.src.chance) })))
        .slice(0, 3)
      : [],
    liquidityCap:
      m.src.liquidityCapUsd !== undefined
        ? `Liquidity cap ${usd(m.src.liquidityCapUsd)}${isFork ? "" : ", advisory in the demo: nothing enforces it until the vault opens markets."}`
        : null,
    rehearsal: s.src.synthetic ? REHEARSAL : null,
    stream: s.src.synthetic ? null : {
      byline: `${s.src.streamer} · ${s.src.platform} · ${viewersText(s.src)}`,
      holdNote:
        s.src.holdPct !== undefined
          ? `Streamer holds ${s.src.holdPct}% of supply. Above-cap markets open as a mirrored pair.`
          : null,
      platform: s.src.platform,
    },
  };
}

/* ---------- the screen ---------- */

function buildHeader(snap: Snapshot, games: GameState[], streams: StreamState[]): HeaderView {
  if (!snap.wallet.signedIn) return { signedIn: false, title: "Game day" };
  const t = totals(games, streams);
  const { usdc, demo } = snap.wallet;
  const missingBalance = snap.wallet.balancesPending ? "…" : "Unavailable";
  const balance = (value: number | null) => value === null ? missingBalance : usd(value);
  if (forkMarket(snap)) return {
    signedIn: true,
    games: { label: "in positions", value: usd(t.real.value + t.demo.value), pl: snap.streamMarketMode === "fork-local" ? unknownMoney : signedMoney(t.real.pl + t.demo.pl + snap.realized.real + snap.realized.demo) },
    streams: null,
    balances: { usdc: balance(usdc === null || demo === null ? null : usdc + demo), demo: null },
  };
  return {
    signedIn: true,
    games: { label: "in Games", value: usd(t.real.value), pl: signedMoney(t.real.pl + snap.realized.real) },
    streams: { label: "in Streams", value: usd(t.demo.value), pl: snap.liveDemoTrades ? unknownMoney : signedMoney(t.demo.pl + snap.realized.demo), tag: "Demo" },
    balances: { usdc: balance(usdc), demo: balance(demo) },
  };
}

function buildBanners(snap: Snapshot, ui: UiState, games: GameState[], streams: StreamState[]): string[] {
  const banners: string[] = [];
  const isFork = forkMarket(snap);
  if (snap.streamMarketMode === "fork-local") banners.push("Local fork · Test collateral and a local fee sponsor.");
  else if (isFork) banners.push("Fork preview · Stream trading and vault deposits are unavailable.");
  else if (snap.liveDemoTrades === "sponsor-unavailable" && streams.length > 0) banners.push("Demo fee sponsorship is unavailable.");
  const streamStatus = isFork || snap.liveDemoTrades === "sponsor-unavailable" ? "" : " Streams still trade.";
  if (snap.region === "readonly") banners.push(`Games are read-only in your region.${streamStatus}`);
  else if (snap.region === "full" && snap.wallet.ofac) banners.push(`Games aren't available for this wallet.${streamStatus}`);
  const watched = games.filter(g => g.status === "live" || g.held.length > 0);
  if (watched.some(g => g.stale)) banners.push("Game prices delayed.");
  if (watched.some(g => g.scoreStale)) banners.push("Scores delayed.");
  const late = streams.flatMap(s => s.markets).filter(m => m.late).length;
  if (crankStale(snap)) banners.push("Crank delayed. No new markets are opening; open markets keep trading.");
  else if (late > 0) banners.push(`Crank delayed. ${late} market${late > 1 ? "s" : ""} waiting for a result.`);
  return banners;
}

/** One dismissible line after the third Follow, for a signed-out Trader. It blocks nothing. */
const followNudge = (snap: Snapshot, ui: UiState): string | null =>
  !snap.wallet.signedIn && snap.follows.length >= 3 && !ui.nudgeDismissed ? "Sign in to keep your Follows on every device." : null;

export function buildScreen(snap: Snapshot, ui: UiState): ScreenView {
  if (snap.region === "blocked")
    return {
      kind: "blocked",
      title: "Not available in your region",
      body: "We can't offer this service where you are. This follows sanctions rules and isn't a judgement about you.",
    };
  const games = gameStates(snap);
  const streams = streamStates(snap);
  return {
    kind: "screen",
    header: buildHeader(snap, games, streams),
    banners: buildBanners(snap, ui, games, streams),
    followNudge: followNudge(snap, ui),
    tab: ui.tab,
    positions: buildPositions(snap, ui, games, streams),
    games: buildGames(snap, ui, games),
    streams: buildStreams(snap, ui, streams),
    discover: buildDiscover(snap, ui, games, streams),
    detail: buildGameDetail(snap, ui, games) ?? buildMarketDetail(snap, ui, streams),
  };
}
