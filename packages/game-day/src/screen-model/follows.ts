/**
 * Follows: what a Trader can Follow (Teams and leagues, never Streamers or coins), how a Follow
 * matches a Game, and the local store. A Team Follow is the registry slug when the Game carries
 * one, so it reaches the Team's league, cup and Champions League Games whatever the title spells;
 * a plain Team name works too, for Games with no slug. A league Follow is the league's name.
 */
import type { SlateGame, Snapshot } from "./types";

/** A Team from the Slate service's registry. `leagues` are league slugs the Team plays in. */
export type TeamEntry = { slug: string; name: string; aliases: string[]; leagues: string[] };

export const MAX_FOLLOWS = 100;

const norm = (s: string): string =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export type Side = "home" | "away";
const sideOf = (g: SlateGame, s: Side) =>
  s === "home" ? { name: g.home, slug: g.homeSlug ?? null } : { name: g.away, slug: g.awaySlug ?? null };

/** The Follow key that matches this Team in this Game, if the Trader follows it. */
export function followedKey(follows: string[], g: SlateGame, s: Side): string | null {
  const t = sideOf(g, s);
  if (t.slug && follows.includes(t.slug)) return t.slug;
  return follows.includes(t.name) ? t.name : null;
}

/** What a Follow button on this Team should send: the slug when known, else the name. */
export const followKeyFor = (g: SlateGame, s: Side): string => sideOf(g, s).slug ?? sideOf(g, s).name;

export const followsTeam = (follows: string[], g: SlateGame): boolean =>
  followedKey(follows, g, "home") !== null || followedKey(follows, g, "away") !== null;

export const followsLeague = (follows: string[], g: SlateGame): boolean => follows.includes(g.league);

export const isFollowedGame = (follows: string[], g: SlateGame): boolean => followsTeam(follows, g) || followsLeague(follows, g);

/** The Teams the Trader follows directly, in Follow order, as names to print and the Games' own keys. */
export function followedTeams(snap: Snapshot): { key: string; name: string }[] {
  const out: { key: string; name: string }[] = [];
  for (const f of snap.follows) {
    const hit = snap.teams?.find(t => t.slug === f);
    if (hit) out.push({ key: f, name: hit.name });
    else if (snap.slate.some(g => g.home === f || g.away === f)) out.push({ key: f, name: f });
  }
  return out;
}

/** Display name for a Follow key (a registry slug becomes the Team's name). */
export const followName = (snap: Snapshot, key: string): string => snap.teams?.find(t => t.slug === key)?.name ?? key;

/** Everything that may be Followed right now: registry Teams, Teams and leagues on the Slate. Nothing from Streams. */
export function followable(snap: Snapshot): Set<string> {
  const ok = new Set<string>();
  for (const t of snap.teams ?? []) {
    ok.add(t.slug);
    ok.add(t.name);
  }
  for (const g of snap.slate) {
    ok.add(g.league);
    ok.add(g.home);
    ok.add(g.away);
    if (g.homeSlug) ok.add(g.homeSlug);
    if (g.awaySlug) ok.add(g.awaySlug);
  }
  // Streams contribute nothing: a coin or Streamer is never in this set.
  return ok;
}

/** Toggle one Follow. Streamers, coins and anything else not a Team or league is refused. */
export function toggleFollow(snap: Snapshot, key: string): { follows: string[]; rejected: boolean } {
  if (snap.follows.includes(key)) return { follows: snap.follows.filter(f => f !== key), rejected: false };
  if (!key || !followable(snap).has(key) || snap.follows.length >= MAX_FOLLOWS) return { follows: snap.follows, rejected: true };
  return { follows: [...snap.follows, key], rejected: false };
}

/** Registry Teams matching a typed query, by name or alias. At most `limit`, best (prefix) matches first. */
export function searchTeams(teams: TeamEntry[], query: string, limit = 8): TeamEntry[] {
  const q = norm(query);
  if (!q) return [];
  const rank = (t: TeamEntry): number => {
    const names = [t.name, ...t.aliases].map(norm);
    if (names.some(n => n.startsWith(q))) return 0;
    return names.some(n => n.includes(q)) ? 1 : 2;
  };
  return teams
    .map(t => ({ t, r: rank(t) }))
    .filter(x => x.r < 2)
    .sort((a, b) => a.r - b.r || a.t.name.localeCompare(b.t.name))
    .slice(0, limit)
    .map(x => x.t);
}

/* ---------- local store ---------- */

export const FOLLOWS_KEY = "game-day:follows:v1";
type Store = Pick<Storage, "getItem" | "setItem">;

/** Read the device's Follows. Anything unreadable is treated as no Follows. */
export function loadFollows(store: Store | undefined): string[] {
  try {
    const raw = store?.getItem(FOLLOWS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 100))].slice(0, MAX_FOLLOWS);
  } catch {
    return [];
  }
}

export function saveFollows(store: Store | undefined, follows: string[]): void {
  try {
    store?.setItem(FOLLOWS_KEY, JSON.stringify(follows));
  } catch {
    /* private mode or full: Follows last this visit only */
  }
}
