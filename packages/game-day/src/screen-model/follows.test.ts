/**
 * Follows and discovery: Game ordering, the tile/row split, the first screen, and the five-source rail.
 * Games are built here from scratch (not the prototype scenes) so every rule has its own case.
 */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi, reduceUi, sceneSnapshot, type GamePosition, type ScreenView, type SlateGame, type Snapshot, type UiState } from "./index";
import { NOW } from "./fixtures";
import { FOLLOWS_KEY, loadFollows, saveFollows, toggleFollow, type TeamEntry } from "./follows";

type Screen = Extract<ScreenView, { kind: "screen" }>;

const game = (id: string, over: Partial<SlateGame> = {}): SlateGame => ({
  id,
  league: "Premier League",
  home: `${id}-home`,
  away: `${id}-away`,
  kickoffAt: NOW + 3600,
  phase: "scheduled",
  minute: 0,
  score: [0, 0],
  prices: { home: 40, draw: 28, away: 32 },
  pricesAt: NOW - 1,
  volume: 100_000,
  ...over,
});
const live = (id: string, over: Partial<SlateGame> = {}) =>
  game(id, { phase: "inplay", minute: 30, kickoffAt: NOW - 1800, ...over });
const held = (gameId: string): GamePosition => ({
  id: `pos-${gameId}`,
  gameId,
  label: "Home",
  kind: "result",
  result: "home",
  side: "YES",
  contracts: 10,
  cost: 5,
});

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return { ...sceneSnapshot("new"), slate: [], streams: [], follows: [], ...over };
}
function screen(s: Snapshot, ui: Partial<UiState> = {}): Screen {
  const v = buildScreen(s, initialUi({ tab: "games", ...ui }));
  if (v.kind !== "screen") throw new Error("blocked");
  return v;
}
const layout = (v: Screen) => v.games.sections.map(s => [s.heading, s.cards.map(c => `${c.id}:${c.display}`)]);

describe("Game ordering and the tile/row split", () => {
  const s = snap({
    follows: ["Followed FC", "Premier League"],
    positions: [held("held-live"), held("held-up"), held("claim"), held("held-awaiting")],
    slate: [
      game("up-late", { home: "Followed FC", kickoffAt: NOW + 7200, league: "La Liga" }),
      game("held-up", { kickoffAt: NOW + 5400, league: "La Liga" }),
      live("fol-live", { home: "Followed FC", league: "La Liga" }),
      live("lg-live", { league: "Premier League", volume: 9_000_000 }), // followed through its league
      live("held-live", { league: "La Liga" }),
      game("fol-up-early", { away: "Followed FC", kickoffAt: NOW + 600, league: "La Liga" }),
      game("claim", { phase: "resolved", result: "home", league: "La Liga", kickoffAt: NOW - 9000 }),
      game("fin", { phase: "resolved", result: "draw", home: "Followed FC", league: "La Liga", kickoffAt: NOW - 9500 }),
      game("held-awaiting", { phase: "fulltime", league: "La Liga", kickoffAt: NOW - 6000, fulltimeAt: NOW - 10 }),
      game("stranger", { league: "La Liga", volume: 8_000_000 }),
      live("stranger-live", { league: "La Liga", volume: 7_000_000 }),
    ],
  });

  it("orders held and live, followed and live, held or followed upcoming by kickoff, Claimable, Finished collapsed", () => {
    const v = screen(s);
    expect(layout(v)).toEqual([
      ["Live now", ["held-live:tile", "held-awaiting:tile", "lg-live:row", "fol-live:row"]],
      ["Later today", ["fol-up-early:row", "held-up:tile", "up-late:row"]],
      ["Ready to claim", ["claim:tile"]],
      ["Finished", ["fin:row"]],
      ["More on the Slate", ["stranger-live:row", "stranger:row"]],
    ]);
    expect(v.games.sections.map(x => x.collapsed ?? false)).toEqual([false, false, false, true, true]);
  });

  it("shows held Games as full tiles and followed ones as one-line rows that expand on tap", () => {
    const row = screen(s).games.sections[0].cards.find(c => c.id === "fol-live")!;
    expect(row).toMatchObject({ display: "row", expanded: false, line: "Followed FC 0–0 fol-live-away · Live 30'" });
    const open = reduceUi(initialUi({ tab: "games" }), { type: "toggle-row", id: "fol-live" });
    expect(screen(s, open).games.sections[0].cards.find(c => c.id === "fol-live")).toMatchObject({ display: "row", expanded: true });
    const closed = reduceUi(open, { type: "toggle-row", id: "fol-live" });
    expect(closed.expanded).toEqual([]);
  });

  it("keeps the league filter working over all sections", () => {
    const v = screen(s, { league: "Premier League" });
    expect(v.games.sections.flatMap(x => x.cards.map(c => c.id))).toEqual(["lg-live"]);
  });
});

describe("Following reaches every competition", () => {
  const registry: TeamEntry[] = [
    { slug: "arsenal", name: "Arsenal", aliases: [], leagues: ["epl", "ucl", "efl"] },
    { slug: "chelsea", name: "Chelsea", aliases: [], leagues: ["epl", "efl"] },
  ];
  const s = (follows: string[]) =>
    snap({
      teams: registry,
      follows,
      slate: [
        game("a-epl", { league: "Premier League", home: "Arsenal", homeSlug: "arsenal" }),
        game("a-ucl", { league: "Champions League", home: "Bayern", away: "Arsenal FC", awaySlug: "arsenal" }), // a different spelling in the title
        game("a-cup", { league: "EFL Cup", home: "Arsenal", homeSlug: "arsenal" }),
        game("c-epl", { league: "Premier League", home: "Chelsea", homeSlug: "chelsea" }),
      ],
    });
  const ids = (v: Screen) => v.games.sections.filter(x => x.heading !== "More on the Slate").flatMap(x => x.cards.map(c => c.id));

  it("a Followed Team shows its league, cup and Champions League Games", () => {
    expect(ids(screen(s(["arsenal"])))).toEqual(["a-epl", "a-ucl", "a-cup"]);
  });
  it("a Team Followed by name works the same when the Game has no slug", () => {
    expect(ids(screen(s(["Arsenal"])))).toEqual(["a-epl", "a-cup"]);
  });
  it("a Followed league shows all of its Slate Games", () => {
    expect(ids(screen(s(["Premier League"])))).toEqual(["a-epl", "c-epl"]);
  });
});

describe("The first screen", () => {
  const slate = [
    game("small", { volume: 10_000 }),
    game("big", { volume: 900_000 }),
    live("live-small", { volume: 20_000 }),
    live("live-big", { volume: 400_000 }),
    game("done", { phase: "resolved", result: "home", volume: 99_000_000, kickoffAt: NOW - 9000 }),
    ...["x1", "x2", "x3", "x4", "x5"].map((id, i) => game(id, { volume: 50_000 - i })),
  ];
  const streams = sceneSnapshot("live").streams.map(st => ({ ...st, markets: st.markets.map(m => ({ ...m, position: undefined })) }));

  it("is the top Games by volume, live first, with every live Stream, a league row and a Team search", () => {
    const v = screen(snap({ slate, streams, teams: [{ slug: "arsenal", name: "Arsenal", aliases: ["The Gunners"], leagues: ["epl"] }] }));
    expect(v.discover.newTrader).toBe(true);
    expect(v.discover.topGames.map(c => c.id)).toEqual(["live-big", "live-small", "big", "x1", "x2", "x3"]);
    expect(v.discover.topGames.every(c => c.display === "tile")).toBe(true);
    expect(v.discover.liveStreams.map(x => x.id)).toEqual(["bonker", "wifhat", "pnut2"]);
    expect(v.discover.leagues).toEqual([{ name: "Premier League", followed: false }]);
    // Games tab: the same Games, nothing finished on top.
    expect(layout(v)[0]).toEqual(["Top Games", ["live-big:tile", "live-small:tile", "big:tile", "x1:tile", "x2:tile", "x3:tile"]]);
  });

  it("the first Follow reshapes it: the top list goes, the Follow's Games lead", () => {
    const before = screen(snap({ slate }));
    expect(before.games.sections[0].heading).toBe("Top Games");
    const after = screen(snap({ slate, follows: ["Premier League"] }));
    expect(after.discover.newTrader).toBe(false);
    expect(after.discover.topGames).toEqual([]);
    expect(after.games.sections[0].heading).toBe("Live now");
  });

  it("a Trader who holds something is not new, even with no Follows", () => {
    const v = screen(snap({ slate, positions: [held("big")] }));
    expect(v.discover.newTrader).toBe(false);
  });
});

describe("Team search", () => {
  const teams: TeamEntry[] = [
    { slug: "manchester-city", name: "Manchester City", aliases: ["Man City"], leagues: ["epl", "ucl", "efl"] },
    { slug: "manchester-united", name: "Manchester United", aliases: ["Man United"], leagues: ["epl"] },
    { slug: "mallorca", name: "Mallorca", aliases: [], leagues: ["lal"] },
  ];
  const search = (q: string, follows: string[] = []) =>
    screen(snap({ teams, follows }), { teamQuery: q }).discover.search;

  it("finds registry Teams by name or alias, ignoring case and accents, and marks the Followed ones", () => {
    expect(search("man c", ["manchester-city"])).toEqual([
      { key: "manchester-city", name: "Manchester City", followed: true, leagues: 3 },
    ]);
    expect(search("MAN").map(t => t.key)).toEqual(["manchester-city", "manchester-united"]);
    expect(search("mállorca").map(t => t.key)).toEqual(["mallorca"]);
  });
  it("shows nothing for an empty query or a Team that is not in the registry", () => {
    expect(search("")).toEqual([]);
    expect(search("Bonker")).toEqual([]);
  });
  it("shows at most 8 results", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ slug: `fc-${i}`, name: `FC ${i}`, aliases: [], leagues: ["epl"] }));
    expect(screen(snap({ teams: many }), { teamQuery: "fc" }).discover.search).toHaveLength(8);
  });
});

describe("What can be Followed", () => {
  const s = snap({
    teams: [{ slug: "arsenal", name: "Arsenal", aliases: [], leagues: ["epl"] }],
    slate: [game("g", { league: "La Liga", home: "Sevilla", away: "Getafe" })],
    streams: sceneSnapshot("live").streams,
  });

  it("adds and removes Teams and leagues", () => {
    expect(toggleFollow(s, "arsenal")).toEqual({ follows: ["arsenal"], rejected: false });
    expect(toggleFollow({ ...s, follows: ["arsenal"] }, "arsenal")).toEqual({ follows: [], rejected: false });
    expect(toggleFollow(s, "La Liga").follows).toEqual(["La Liga"]);
    expect(toggleFollow(s, "Sevilla").follows).toEqual(["Sevilla"]); // a Team on the Slate
  });
  it("refuses Streamers and coins", () => {
    for (const name of ["$BONKER", "devcook", "bonker", "$WIFHAT"]) {
      expect(toggleFollow(s, name)).toEqual({ follows: [], rejected: true });
    }
  });
  it("refuses a name that is neither a Team nor a league, and tidies stored junk", () => {
    expect(toggleFollow(s, "Nobody FC").rejected).toBe(true);
    expect(toggleFollow({ ...s, follows: ["arsenal"] }, "").rejected).toBe(true);
  });
});

describe("The sign-in nudge", () => {
  const three = ["Arsenal", "Inter", "La Liga"];
  const banners = (follows: string[], over: Partial<Snapshot> = {}, ui: Partial<UiState> = {}) =>
    screen(snap({ follows, ...over }), ui).banners.filter(b => b.startsWith("Sign in"));
  it("shows one line after the third Follow, not before", () => {
    expect(banners(three.slice(0, 2))).toEqual([]);
    expect(banners(three)).toEqual(["Sign in to keep your Follows on every device."]);
    expect(banners([...three, "Roma"])).toHaveLength(1);
  });
  it("is dismissible and never shown to a signed-in Trader", () => {
    expect(banners(three, {}, reduceUi(initialUi(), { type: "dismiss-nudge" }))).toEqual([]);
    const signedIn = sceneSnapshot("live").wallet;
    expect(banners(three, { wallet: signedIn })).toEqual([]);
  });
});

describe("the discovery rail on Positions", () => {
  const rail = (s: Snapshot) => screen(s, { tab: "positions" }).positions.find.filter(f => f.rail).map(f => f.key);
  const liveStreams = sceneSnapshot("live").streams; // the Trader has positions on all three coins
  const noPositions = (streams: Snapshot["streams"]): Snapshot["streams"] => streams.map(st => ({ ...st, markets: st.markets.map(m => ({ ...m, position: undefined })) }));

  const slate = [
    live("t-live", { home: "Team A", volume: 1_000_000 }),
    game("t-today", { home: "Team A", kickoffAt: NOW + 3600, volume: 10 }),
    game("t-next", { away: "Team A", kickoffAt: NOW + 3 * 86_400, volume: 10 }),
    game("l-today", { league: "La Liga", kickoffAt: NOW + 7200, volume: 20 }),
    game("sugg-1", { volume: 30 }),
    game("sugg-2", { volume: 40 }),
    game("big-1", { volume: 9_000_000 }),
    game("big-2", { volume: 8_000_000 }),
    game("big-3", { volume: 7_000_000 }),
    game("big-4", { volume: 6_000_000 }),
  ];

  it("fills the five sources in order: coin traded, today's Follows, next match, Jupiter's, top Games", () => {
    const s = snap({ slate, follows: ["Team A", "La Liga"], suggested: ["sugg-2", "sugg-1"] });
    expect(rail(s)).toEqual(["t-live", "t-today", "l-today", "t-next", "sugg-2"]);
    expect(rail(snap({ slate, suggested: ["sugg-2", "sugg-1"] }))).toEqual(["sugg-2", "sugg-1", "big-1", "big-2", "big-3"]);
  });

  it("1. a live Stream on a coin the Trader has traded comes first", () => {
    const s = snap({ slate, streams: liveStreams, follows: [] });
    const r = screen(s, { tab: "positions" }).positions.find.filter(f => f.rail);
    expect(r[0]).toMatchObject({ key: "bonker-up", sub: "Opens in 74s · a coin you've traded · Demo" });
    // A live Stream on a coin never traded is not rule 1.
    expect(rail(snap({ slate, streams: noPositions(liveStreams), follows: [] }))[0]).toBe("big-1");
  });

  it("never shows a Game the Trader holds, a finished one, or the same Game twice", () => {
    const s = snap({
      slate: [...slate, game("fin", { phase: "resolved", result: "home", volume: 99_000_000, kickoffAt: NOW - 9000 })],
      follows: ["Team A", "Premier League"],
      positions: [held("t-today"), held("big-1")],
      suggested: ["t-today", "big-2", "big-2", "fin", "t-live"],
    });
    const r = rail(s);
    expect(r).not.toContain("t-today");
    expect(r).not.toContain("big-1");
    expect(r).not.toContain("fin");
    expect(new Set(r).size).toBe(r.length);
    expect(r.length).toBeLessThanOrEqual(5);
    expect(r.filter(x => x === "big-2")).toHaveLength(1);
  });

  it("4. Jupiter's suggestions are kept only if they are on the Slate", () => {
    const s = snap({ slate, follows: [], suggested: ["not-on-slate", "sugg-1"] });
    expect(rail(s).slice(0, 2)).toEqual(["sugg-1", "big-1"]);
    expect(rail(s)).not.toContain("not-on-slate");
  });

  it("3. a followed Team's next match is its soonest upcoming Game not already listed", () => {
    const s = snap({ slate, follows: ["Team A"] });
    expect(rail(s)).toEqual(["t-live", "t-today", "t-next", "big-1", "big-2"]);
    expect(screen(s, { tab: "positions" }).positions.find.find(f => f.key === "t-next")!.sub).toBe("Next up for Team A");
  });

  it("5. tops up with the Slate's top Games by volume, and stops at five", () => {
    expect(rail(snap({ slate, follows: [] }))).toEqual(["big-1", "big-2", "big-3", "big-4", "t-live"]);
  });

  it("still lists other live Stream markets after the rail, never twice", () => {
    const traded = noPositions(liveStreams);
    traded[0].markets[0].position = { side: "YES", shares: 1, cost: 1 }; // bonker-cap
    const find = screen(snap({ slate, streams: traded, follows: [] }), { tab: "positions" }).positions.find;
    const keys = find.map(f => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(find.filter(f => f.rail).length).toBeLessThanOrEqual(5);
    expect(find.filter(f => f.rail).map(f => f.key)[0]).toBe("bonker-up");
    expect(find.find(f => f.key === "wifhat-up")).toMatchObject({ sub: expect.stringContaining("Demo") });
    expect(find.find(f => f.key === "wifhat-up")!.rail).toBeUndefined();
  });
});

describe("Follows on this device", () => {
  const fake = (init?: string) => {
    const m = new Map<string, string>(init === undefined ? [] : [[FOLLOWS_KEY, init]]);
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  it("keeps Follows between visits", () => {
    const store = fake();
    saveFollows(store, ["arsenal", "La Liga"]);
    expect(loadFollows(store)).toEqual(["arsenal", "La Liga"]);
  });
  it("treats nothing, junk or a missing store as no Follows", () => {
    expect(loadFollows(fake())).toEqual([]);
    expect(loadFollows(fake("{nope"))).toEqual([]);
    expect(loadFollows(fake('{"a":1}'))).toEqual([]);
    expect(loadFollows(undefined)).toEqual([]);
  });
  it("drops non-strings and repeats", () => {
    expect(loadFollows(fake('["a", 3, "a", "", null, "b"]'))).toEqual(["a", "b"]);
  });
  it("does not throw when storage is full", () => {
    expect(() => saveFollows({ getItem: () => null, setItem: () => { throw new Error("quota"); } }, ["a"])).not.toThrow();
  });
});
