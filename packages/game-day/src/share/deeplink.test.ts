import { describe, expect, it } from "vitest";
import { buildScreen, initialUi, sceneSnapshot, type SlateGame, type Snapshot } from "~/screen-model";
import { NOW } from "~/screen-model/fixtures";
import { cardFromQuery } from "./card";
import { followFromLink, openFromLink, parseDeepLink, type DeepLink } from "./deeplink";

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
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({ ...sceneSnapshot("new"), slate: [], streams: [], follows: [], ...over });

describe("opening a shared market", () => {
  it("opens that Game's detail over the visitor's own first screen, on the picked result", () => {
    const ui = openFromLink(initialUi({ tab: "games" }), { kind: "game", id: "g1", result: "away", card: null });
    expect(ui.tab).toBe("games");
    expect(ui.detail).toMatchObject({ kind: "game", id: "g1", result: "away" });
  });
  it("never opens the sharer's side or mode: a position link shows the card, not a position", () => {
    const link: DeepLink = { kind: "game", id: "g1", result: "home", card: { kind: "game", home: "A", away: "B", result: "home", side: "NO", entry: 30 } };
    expect(openFromLink(initialUi(), link).detail).toEqual({ kind: "game", id: "g1", result: "home", side: "YES", mode: "buy" });
  });
  it("a Nothing-or-read-only visitor still gets the same detail, under their own tier", () => {
    const s = snap({ region: "readonly", slate: [game("g1")] });
    const v = buildScreen(s, openFromLink(initialUi({ tab: "games" }), { kind: "game", id: "g1", card: null }));
    if (v.kind !== "screen" || v.detail?.kind !== "game") throw new Error("expected a game detail");
    expect(v.detail.regionNote).toContain("read-only");
  });
  it("a Stream market link opens the market detail", () => {
    expect(openFromLink(initialUi(), { kind: "market", id: "m1", card: null }).detail).toMatchObject({ kind: "market", id: "m1" });
  });
});

describe("a settled market's link", () => {
  it("shows its result and live Games to look at next, never the settled Game itself", () => {
    const s = snap({
      slate: [
        game("done", { phase: "resolved", result: "home", kickoffAt: NOW - 9000 }),
        game("a", { phase: "inplay", minute: 20, kickoffAt: NOW - 1200, volume: 5 }),
        game("b", { phase: "inplay", minute: 40, kickoffAt: NOW - 2400, volume: 900 }),
        game("later"),
      ],
    });
    const v = buildScreen(s, openFromLink(initialUi({ tab: "games" }), { kind: "game", id: "done", card: null }));
    if (v.kind !== "screen" || v.detail?.kind !== "game") throw new Error("expected a game detail");
    expect(v.detail.settled?.text).toBe("Result: done-home.");
    expect(v.detail.more.map(m => m.id)).toEqual(["b", "a"]);
  });
  it("an open Game has no suggestions list", () => {
    const s = snap({ slate: [game("a", { phase: "inplay", kickoffAt: NOW - 600 }), game("b", { phase: "inplay", kickoffAt: NOW - 600 })] });
    const v = buildScreen(s, openFromLink(initialUi(), { kind: "game", id: "a", card: null }));
    if (v.kind !== "screen" || v.detail?.kind !== "game") throw new Error("expected a game detail");
    expect(v.detail.more).toEqual([]);
  });
});

describe("Follow links", () => {
  const teams = [{ slug: "arsenal", name: "Arsenal", aliases: [], leagues: ["Premier League"] }];
  it("/t/<team> adds a local Follow and can undo it", () => {
    const r = followFromLink(snap({ teams }), { kind: "team", slug: "arsenal" });
    expect(r).toMatchObject({ follows: ["arsenal"], toast: "Following Arsenal.", undo: [] });
  });
  it("/l/<league> follows a league on the Slate", () => {
    const r = followFromLink(snap({ slate: [game("g1")] }), { kind: "league", name: "Premier League" });
    expect(r?.follows).toEqual(["Premier League"]);
  });
  it("already followed, or not a registry Team or Slate league, changes nothing", () => {
    expect(followFromLink(snap({ teams, follows: ["arsenal"] }), { kind: "team", slug: "arsenal" })).toBeNull();
    expect(followFromLink(snap({ teams }), { kind: "team", slug: "dogwifhat" })).toBeNull();
    expect(followFromLink(snap(), { kind: "league", name: "Nowhere League" })).toBeNull();
  });
});

describe("reading a link", () => {
  const parse = (path: string, q = "") => parseDeepLink(path, new URLSearchParams(q), cardFromQuery);
  it("reads share links, with the card", () => {
    expect(parse("/g/evt-1", "k=game&h=A&a=B&r=away")).toMatchObject({ kind: "game", id: "evt-1", result: "away", card: { kind: "game", home: "A" } });
    expect(parse("/m/pnut%205", "k=market&t=PNUT")).toMatchObject({ kind: "market", id: "pnut 5" });
    expect(parse("/t/arsenal")).toEqual({ kind: "team", slug: "arsenal" });
    expect(parse("/l/Premier%20League")).toEqual({ kind: "league", name: "Premier League" });
  });
  it("reads an alert's link, /?open=game:<id>, as the same thing", () => {
    expect(parse("/", "open=game:evt-1")).toEqual({ kind: "game", id: "evt-1", card: null });
    expect(parse("/", "open=market:m1")).toEqual({ kind: "market", id: "m1", card: null });
  });
  it("anything else is no link", () => {
    expect(parse("/")).toBeNull();
    expect(parse("/settle")).toBeNull();
    expect(parse("/x/y")).toBeNull();
  });
});
