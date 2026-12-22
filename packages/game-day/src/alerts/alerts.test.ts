import { describe, expect, it } from "vitest";
import { sceneSnapshot } from "~/screen-model/fixtures";
import type { GamePosition, SlateGame, Snapshot, StreamSource } from "~/screen-model/types";
import { type AlertPrefs, alertTargets, deepLink, evaluateAlerts, NO_ALERTS, openFromSearch } from "./alerts";

const game = (over: Partial<SlateGame> = {}): SlateGame => ({
  id: "g1", league: "Premier League", home: "Arsenal", away: "Chelsea", kickoffAt: 1000, phase: "inplay", minute: 30,
  score: [0, 0], prices: { home: 55, draw: 25, away: 20 }, pricesAt: 1000, volume: 1, ...over,
});
const held = (over: Partial<GamePosition> = {}): GamePosition => ({
  id: "p1", gameId: "g1", label: "Arsenal", kind: "result", result: "home", side: "YES", contracts: 10, cost: 5, marketIdHash: "h1", ...over,
});
const stream = (outcome?: "yes" | "no" | "split", chance = 50): StreamSource => ({
  id: "s1", coin: "$DOG", streamer: "kay", platform: "Pump.fun", viewers: 1,
  markets: [{ id: "m1", template: "updown", title: "$DOG up in 5 min", windowMin: 5, opensAt: 0, closesAt: 2000, lookbackSecs: 60, chance, history: [], outcome, position: { side: "YES", shares: 4, cost: 2 } }],
});
const snap = (over: Partial<Snapshot>): Snapshot => ({ ...sceneSnapshot("new"), now: 1000, slate: [], positions: [], streams: [], marketResults: {}, readings: {}, ...over });
const on: AlertPrefs = { settle: true, prices: [] };
const BANNED = /\b(bet|bets|betting|odds)\b/i;

describe("alerts are off until the Trader turns them on", () => {
  it("tells nothing by default, even when a held Game is claimable", () => {
    const s = snap({ slate: [game()], positions: [held()], marketResults: { h1: "yes" } });
    expect(evaluateAlerts(NO_ALERTS, s, {}).notices).toEqual([]);
  });
});

describe("settlement notices", () => {
  it("fires once when a held Game becomes claimable, and links to the Game", () => {
    const before = snap({ slate: [game()], positions: [held()] });
    const after = snap({ slate: [game({ phase: "resolved", result: "home" })], positions: [held()], marketResults: { h1: "yes" } });
    const r1 = evaluateAlerts(on, before, {});
    expect(r1.notices).toEqual([]);
    const r2 = evaluateAlerts(on, after, r1.memory);
    expect(r2.notices).toHaveLength(1);
    expect(r2.notices[0]).toMatchObject({ title: "Arsenal v Chelsea is ready to claim", href: "/?open=game:g1" });
    expect(evaluateAlerts(on, after, r2.memory).notices).toEqual([]);
  });
  it("says nothing for a Game the Trader does not hold", () => {
    const after = snap({ slate: [game({ phase: "resolved", result: "home" })], positions: [], marketResults: {} });
    expect(evaluateAlerts(on, after, {}).notices).toEqual([]);
  });
  it("labels a Stream market notice Demo and links to the market", () => {
    const r1 = evaluateAlerts(on, snap({ streams: [stream()] }), {});
    const r2 = evaluateAlerts(on, snap({ streams: [stream("yes")] }), r1.memory);
    expect(r2.notices).toHaveLength(1);
    expect(r2.notices[0].title).toBe("Demo: $DOG up in 5 min settled Yes");
    expect(r2.notices[0].href).toBe("/?open=market:m1");
  });
  it("tells a Trader who comes back to an already claimable Game", () => {
    const s = snap({ slate: [game({ phase: "resolved", result: "home" })], positions: [held()], marketResults: { h1: "yes" } });
    expect(evaluateAlerts(on, s, {}).notices).toHaveLength(1);
  });
});

describe("price alerts", () => {
  const above: AlertPrefs = { settle: false, prices: [{ id: "a", kind: "game", targetId: "g1", result: "home", cents: 60, dir: "above" }] };
  it("fires when the price crosses the line, not while it stays across, and re-arms on the way back", () => {
    const at = (home: number) => snap({ slate: [game({ prices: { home, draw: 25, away: 20 } })] });
    let r = evaluateAlerts(above, at(55), {});
    expect(r.notices).toEqual([]);
    r = evaluateAlerts(above, at(61), r.memory);
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0]).toMatchObject({ title: "Arsenal is now 61¢ at Arsenal v Chelsea", href: "/?open=game:g1" });
    r = evaluateAlerts(above, at(65), r.memory);
    expect(r.notices).toEqual([]);
    r = evaluateAlerts(above, at(50), r.memory);
    r = evaluateAlerts(above, at(60), r.memory);
    expect(r.notices).toHaveLength(1);
  });
  it("does not fire on the first look even if already across", () => {
    expect(evaluateAlerts(above, snap({ slate: [game({ prices: { home: 80, draw: 10, away: 10 } })] }), {}).notices).toEqual([]);
  });
  it("watches the NO side of a Stream market as 100 minus the chance, labelled Demo", () => {
    const rule: AlertPrefs = { settle: false, prices: [{ id: "b", kind: "market", targetId: "m1", side: "NO", cents: 40, dir: "below" }] };
    let r = evaluateAlerts(rule, snap({ streams: [stream(undefined, 50)] }), {});
    r = evaluateAlerts(rule, snap({ streams: [stream(undefined, 65)] }), r.memory); // NO = 35c
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0].title).toBe("Demo: No is now 35¢ on $DOG up in 5 min");
    expect(r.notices[0].href).toBe("/?open=market:m1");
  });
});

describe("wording and links", () => {
  it("never says bet or odds", () => {
    const r1 = evaluateAlerts({ settle: true, prices: [{ id: "a", kind: "game", targetId: "g1", result: "home", cents: 60, dir: "above" }] }, snap({ slate: [game()], positions: [held()], streams: [stream()] }), {});
    const r2 = evaluateAlerts({ settle: true, prices: [{ id: "a", kind: "game", targetId: "g1", result: "home", cents: 60, dir: "above" }] }, snap({ slate: [game({ prices: { home: 70, draw: 20, away: 10 }, phase: "resolved", result: "home" })], positions: [held()], marketResults: { h1: "yes" }, streams: [stream("no")] }), r1.memory);
    expect(r2.notices.length).toBeGreaterThan(1);
    for (const n of r2.notices) expect(`${n.title} ${n.body}`).not.toMatch(BANNED);
  });
  it("round-trips a deep link", () => {
    expect(deepLink({ kind: "game", id: "g1" })).toBe("/?open=game:g1");
    expect(openFromSearch("?open=market:m1&tab=games")).toEqual({ kind: "market", id: "m1" });
    expect(openFromSearch("?open=game:g%201")).toEqual({ kind: "game", id: "g 1" });
    expect(openFromSearch("?open=junk")).toBeNull();
    expect(openFromSearch("")).toBeNull();
  });
});

describe("what a Trader can set an alert on", () => {
  it("lists each result of a Game and each side of a Stream market, Stream ones labelled Demo", () => {
    const t = alertTargets(snap({ slate: [game()], streams: [stream()] }));
    expect(t.map(x => x.label)).toEqual([
      "Arsenal v Chelsea: Arsenal",
      "Arsenal v Chelsea: Draw",
      "Arsenal v Chelsea: Chelsea",
      "Demo: $DOG up in 5 min: Yes",
      "Demo: $DOG up in 5 min: No",
    ]);
    expect(t[0]).toMatchObject({ kind: "game", targetId: "g1", result: "home" });
    expect(t[4]).toMatchObject({ kind: "market", targetId: "m1", side: "NO" });
  });
  it("leaves out Games that are over", () => {
    expect(alertTargets(snap({ slate: [game({ phase: "resolved", result: "home" })] }))).toEqual([]);
  });
});

describe("a synthetic Streamer's market", () => {
  const rehearsal = (outcome?: "yes", chance = 50): StreamSource => ({ id: "synthetic-m", synthetic: true, coin: "$DOG", markets: stream(outcome, chance).markets });

  it("is called a rehearsal when it settles", () => {
    const { notices } = evaluateAlerts(on, snap({ streams: [rehearsal("yes")] }), {});
    expect(notices.map(n => n.title)).toEqual(["Demo · Rehearsal market: $DOG up in 5 min settled Yes"]);
  });
  it("is called a rehearsal when its price crosses the line", () => {
    const rule: AlertPrefs = { settle: false, prices: [{ id: "b", kind: "market", targetId: "m1", side: "YES", cents: 60, dir: "above" }] };
    const first = evaluateAlerts(rule, snap({ streams: [rehearsal()] }), {});
    const { notices } = evaluateAlerts(rule, snap({ streams: [rehearsal(undefined, 61)] }), first.memory);
    expect(notices.map(n => n.title)).toEqual(["Demo · Rehearsal market: Yes is now 61¢ on $DOG up in 5 min"]);
  });
  it("is called a rehearsal among the alert choices", () => {
    expect(alertTargets(snap({ streams: [rehearsal()] })).map(t => t.label)).toEqual([
      "Demo · Rehearsal market: $DOG up in 5 min: Yes",
      "Demo · Rehearsal market: $DOG up in 5 min: No",
    ]);
  });
});
