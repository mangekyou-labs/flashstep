/** Pure Slate rules: which events qualify, the game day, and how an event becomes a Game. */
import type { SlateConfig, TeamRegistry } from "./config.ts";
import type { JupEvent, JupMarket, JupScore } from "./jupiter.ts";

export type Result = "home" | "draw" | "away";
export type Phase = "scheduled" | "inplay" | "fulltime" | "resolved";

/** Mirrors the frontend's `SlateGame`, plus the service's extras. */
export type SlateGame = {
  id: string;
  league: string;
  leagueSlug: string;
  home: string;
  away: string;
  homeSlug: string | null;
  awaySlug: string | null;
  homeColor: string | null; // accent only
  awayColor: string | null;
  kickoffAt: number;
  phase: Phase;
  minute: number;
  score: [number, number];
  prices: Record<Result, number>; // cents
  pricesAt: number;
  pricesTarget: number; // seconds between refreshes for this Game
  pricesStale: boolean;
  scoresAt?: number;
  scoresStale: boolean;
  volume: number; // USD, moneyline
  result?: Result;
  fulltimeAt?: number;
  marketIds: Record<Result, string | null>;
};

const DAY = 86_400;

/** The 06:00-06:00 UTC game day containing `now` (unix s). */
export function gameDay(now: number, startHour: number): { start: number; end: number } {
  const shifted = now - startHour * 3600;
  const start = Math.floor(shifted / DAY) * DAY + startHour * 3600;
  return { start, end: start + DAY };
}

const moneyline = (e: JupEvent): JupMarket[] => (e.markets ?? []).filter(m => m.sportsMarketType === "moneyline");

/** Moneyline volume in USD: the sum of its three markets' own volume. */
export const moneylineVolume = (e: JupEvent): number => moneyline(e).reduce((a, m) => a + (m.pricing?.volume ?? 0), 0);

export const splitTitle = (title: string): { home: string; away: string } | null => {
  const m = title.split(/\s+vs\.?\s+/i);
  return m.length === 2 ? { home: m[0].trim(), away: m[1].trim() } : null;
};

/** Football has a Draw in its moneyline; the other sports Jupiter lists have two ways. */
export const isFootball = (e: JupEvent): boolean => moneyline(e).some(m => /^draw$/i.test(m.title));

export const beginAt = (e: JupEvent): number => Number(e.beginAt);

export function qualifies(e: JupEvent, cfg: SlateConfig): boolean {
  return (
    cfg.leagues.some(l => l.slug === e.subcategory) &&
    splitTitle(e.metadata.title) !== null &&
    moneylineVolume(e) >= cfg.volumeFloorUsd
  );
}

const cents = (micro: number | undefined): number => Math.round((micro ?? 0) / 10_000);

export function parseScore(s: JupScore | undefined): { score: [number, number]; minute: number; ended: boolean; live: boolean } {
  const m = /^\s*(\d+)\s*[-–:]\s*(\d+)\s*$/.exec(s?.score ?? "");
  const minute = parseInt(String(s?.elapsed ?? ""), 10);
  return {
    score: m ? [Number(m[1]), Number(m[2])] : [0, 0],
    minute: Number.isFinite(minute) ? minute : 0,
    ended: s?.ended === true,
    live: s?.live === true,
  };
}

export function resolveTeam(reg: TeamRegistry, league: string, abbr: string | null | undefined, name: string): string | null {
  const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
  const byAbbr = abbr ? reg.teams.find(t => t.entries.some(e => e.league === league && e.abbr === abbr.toLowerCase())) : undefined;
  const hit = byAbbr ?? reg.teams.find(t => norm(t.name) === norm(name) || t.aliases.some(a => norm(a) === norm(name)));
  return hit?.slug ?? null;
}

export type Tracked = {
  event: JupEvent;
  pricesAt: number;
  score?: JupScore;
  scoresAt?: number;
  fulltimeAt?: number;
};

/** Build one Game from the last events and scores. Returns null if the title doesn't give two teams. */
export function toGame(t: Tracked, now: number, cfg: SlateConfig, reg: TeamRegistry): SlateGame | null {
  const e = t.event;
  const names = splitTitle(e.metadata.title);
  if (!names) return null;
  const ml = moneyline(e);
  const slug = e.subcategory ?? "";
  const pick = (r: Result): JupMarket | undefined =>
    r === "draw"
      ? ml.find(m => /^draw$/i.test(m.title))
      : ml.find(m => m.title.toLowerCase() === (r === "home" ? names.home : names.away).toLowerCase());
  const mk = { home: pick("home"), draw: pick("draw"), away: pick("away") };
  const resolved = (["home", "draw", "away"] as Result[]).find(r => mk[r]?.result === "yes");
  const sc = parseScore(t.score);
  const kickoffAt = beginAt(e);
  const phase: Phase = resolved
    ? "resolved"
    : sc.ended
      ? "fulltime"
      : e.isLive || sc.live
        ? "inplay"
        : "scheduled";
  const pricesTarget = phase === "scheduled" && kickoffAt > now ? cfg.cadenceSecs.upcoming : cfg.cadenceSecs.live;
  const scored = phase !== "scheduled";
  const price = (r: Result) => cents(mk[r]?.pricing?.buyYesPriceUsd);
  return {
    id: e.eventId,
    league: cfg.leagues.find(l => l.slug === slug)?.name ?? e.metadata.league ?? slug, // our name, so chips stay stable across seasons
    leagueSlug: slug,
    home: names.home,
    away: names.away,
    homeSlug: resolveTeam(reg, slug, mk.home?.team?.abbreviation, names.home),
    awaySlug: resolveTeam(reg, slug, mk.away?.team?.abbreviation, names.away),
    homeColor: mk.home?.team?.color ?? null,
    awayColor: mk.away?.team?.color ?? null,
    kickoffAt,
    phase,
    minute: sc.minute,
    score: sc.score,
    prices: { home: price("home"), draw: price("draw"), away: price("away") },
    pricesAt: t.pricesAt,
    pricesTarget,
    pricesStale: now - t.pricesAt > 2 * pricesTarget,
    ...(t.scoresAt !== undefined ? { scoresAt: t.scoresAt } : {}),
    scoresStale: scored && t.scoresAt !== undefined && now - t.scoresAt > 2 * cfg.cadenceSecs.live,
    volume: moneylineVolume(e),
    ...(resolved ? { result: resolved } : {}),
    ...(t.fulltimeAt !== undefined ? { fulltimeAt: t.fulltimeAt } : {}),
    marketIds: { home: mk.home?.marketId ?? null, draw: mk.draw?.marketId ?? null, away: mk.away?.marketId ?? null },
  };
}
