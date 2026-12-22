import { describe, expect, it } from "vitest";
import { buildCard, cardFromQuery, cardToQuery, type CardSpec } from "./card";

const game: CardSpec = { kind: "game", home: "Arsenal", away: "Chelsea", result: "home", prices: { home: 58, draw: 24, away: 18 } };

describe("share card text", () => {
  it("a market card with no position shows the three prices, settled by Polymarket", () => {
    const c = buildCard(game);
    expect(c.title).toBe("Arsenal v Chelsea");
    expect(c.line).toBe("Arsenal 58¢ · Draw 24¢ · Chelsea 18¢");
    expect(c.footer).toBe("Settled by Polymarket");
  });
  it("a position card gives side, entry, current price and the return as a percentage, as a Trader", () => {
    const c = buildCard({ ...game, side: "YES", entry: 46, now: 58 });
    expect(c.line).toBe("A Trader's YES on Arsenal to win: bought at 46¢, now 58¢. Return +26%.");
  });
  it("a settled position shows the result and the return", () => {
    expect(buildCard({ ...game, side: "YES", entry: 40, outcome: "won" }).line).toBe("A Trader's YES on Arsenal to win: bought at 40¢. Settled, YES won. Return +150%.");
    expect(buildCard({ ...game, side: "YES", entry: 40, outcome: "lost" }).line).toContain("Return -100%.");
    expect(buildCard({ ...game, side: "NO", entry: 50, outcome: "split" }).line).toContain("Settled, split at 50¢ a share. Return +0%.");
  });
  it("a settled market card without a position shows the result", () => {
    expect(buildCard({ ...game, outcome: "won" }).line).toBe("Settled: Arsenal won.");
    expect(buildCard({ ...game, result: "draw", outcome: "won" }).line).toBe("Settled: Draw.");
  });
  it("dollars appear only when switched on, and never on a Demo card", () => {
    const pos = { ...game, side: "YES" as const, entry: 46, now: 58, usdIn: 12.4 };
    expect(buildCard(pos).line).not.toContain("$");
    expect(buildCard({ ...pos, showUsd: true }).line).toContain("$12.40 in");
    const demo: CardSpec = { kind: "market", title: "PNUT up or down, 5 min", side: "YES", entry: 41, now: 55, usdIn: 20, showUsd: true };
    const c = buildCard(demo);
    expect(c.footer).toBe("Demo");
    expect(JSON.stringify(c)).not.toContain("$");
    expect(c.line).toBe("A Trader's YES: bought at 41¢, now 55¢. Return +34%. Demo USDC.");
  });
  it("never uses bet or odds, and never an address", () => {
    const all = [game, { ...game, side: "NO" as const, entry: 30, now: 20 }, { kind: "market", title: "X" } as CardSpec].map(s => JSON.stringify(buildCard(s)).toLowerCase());
    for (const t of all) expect(t).not.toMatch(/\bbet|odds|[1-9A-HJ-NP-Za-km-z]{32,}/);
  });
});

describe("a rehearsal market's card", () => {
  const spec: CardSpec = { kind: "market", title: "TEST · Will $TEST be up in 15 min?", now: 50, rehearsal: true };
  it("says so in the title and footer, for the preview and the post text", () => {
    const c = buildCard(spec);
    expect(c.title).toBe("Rehearsal market: TEST · Will $TEST be up in 15 min?");
    expect(c.footer).toBe("Demo · Opened by the operator for testing. No Streamer or broadcast is behind it.");
  });
  it("keeps the label through the link", () => {
    expect(cardFromQuery(new URLSearchParams(cardToQuery(spec)))).toEqual(spec);
  });
});

describe("share card query", () => {
  it("round-trips", () => {
    const spec: CardSpec = { ...game, side: "NO", entry: 30, now: 20, usdIn: 5, showUsd: true };
    expect(cardFromQuery(new URLSearchParams(cardToQuery(spec)))).toEqual(spec);
  });
  it("rejects junk instead of rendering it", () => {
    expect(cardFromQuery(new URLSearchParams("k=game&h=A&a=B&r=sideways"))).toBeNull();
    expect(cardFromQuery(new URLSearchParams(""))).toBeNull();
  });
  it("drops dollars from a Demo card even if the link asks", () => {
    const q = new URLSearchParams({ k: "market", t: "PNUT", side: "YES", e: "41", n: "55", u: "20", usd: "1" });
    expect(cardFromQuery(q)).toEqual({ kind: "market", title: "PNUT", side: "YES", entry: 41, now: 55 });
  });
  it("trims long text and keeps address-like strings out of names", () => {
    const q = new URLSearchParams({ k: "market", t: "8Fq3aTgZu4mWk1cXrLhJ9aYb7sDe5nQ2oVxCzPrv9sWe" });
    expect(cardFromQuery(q)).toBeNull();
  });
});

it("only puts dollar amounts in a position link when the Trader opts in", () => {
  const spec: CardSpec = { ...game, side: "YES", entry: 40, now: 50, usdIn: 12.4 };
  expect(new URLSearchParams(cardToQuery(spec)).has("u")).toBe(false);
  expect(new URLSearchParams(cardToQuery({ ...spec, showUsd: true })).get("u")).toBe("12.4");
});

it("rejects a card with an address embedded in its title or a zero entry", () => {
  expect(cardFromQuery(new URLSearchParams("k=market&t=Coin%208Fq3aTgZu4mWk1cXrLhJ9aYb7sDe5nQ2oVxCzPrv9sWe"))).toBeNull();
  expect(cardFromQuery(new URLSearchParams("k=market&t=Coin&side=YES&e=0&n=10"))).toBeNull();
});
