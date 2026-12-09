import { describe, expect, it } from "vitest";
import type { SlateConfig } from "../src/config.ts";
import { checkLeagues } from "../src/leagues.ts";
import { JupiterClient } from "../src/jupiter.ts";
import { loadSlateConfig, loadTeamRegistry } from "../src/config.ts";
import { buildRegistry } from "../src/teams.ts";
import { ev, FakeJupiter } from "./fake-jupiter.ts";

const cfg = { leagues: [{ slug: "epl", name: "Premier League" }, { slug: "zzz", name: "Nope League" }] } as SlateConfig;
const none = { merge: [], rename: {}, drop: [] };

describe("Team registry script", () => {
  it("maps each Team to (league, abbreviation) pairs and a slug, across competitions", () => {
    const events = [
      ev({ id: "1", slug: "epl", home: "Manchester City", away: "Chelsea", homeAbbr: "mci", awayAbbr: "che", beginAt: 1 }),
      ev({ id: "2", slug: "epl", home: "Chelsea", away: "Arsenal", homeAbbr: "che", awayAbbr: "ars", beginAt: 1 }),
    ];
    const { registry, clashes } = buildRegistry(events, { ...cfg, leagues: [{ slug: "epl", name: "x" }] }, none);
    expect(registry.teams.map(t => t.slug)).toEqual(["arsenal", "chelsea", "manchester-city"]);
    expect(registry.teams.find(t => t.slug === "chelsea")?.entries).toEqual([{ league: "epl", abbr: "che" }]);
    expect(clashes).toEqual([]);
  });

  it("reports a clash and lets a hand-written rename fix it", () => {
    const events = [
      ev({ id: "1", slug: "epl", home: "Man City", away: "Chelsea", homeAbbr: "mci", awayAbbr: "che", beginAt: 1 }),
      ev({ id: "2", slug: "epl", home: "Manchester City", away: "Arsenal", homeAbbr: "mci", awayAbbr: "ars", beginAt: 1 }),
    ];
    const c = { ...cfg, leagues: [{ slug: "epl", name: "x" }] };
    expect(buildRegistry(events, c, none).clashes).toEqual([{ league: "epl", abbr: "mci", names: ["Man City", "Manchester City"] }]);
    const fixed = buildRegistry(events, c, { ...none, rename: { "Man City": "Manchester City" } });
    expect(fixed.clashes).toEqual([]);
    expect(fixed.registry.teams.find(t => t.slug === "manchester-city")?.aliases).toEqual(["Man City"]);
  });
});

describe("League slug check", () => {
  it("flags a slug the API does not know", async () => {
    const fake = new FakeJupiter();
    await fake.start();
    fake.events = [ev({ id: "1", slug: "epl", league: "Premier League", home: "A", away: "B", beginAt: 1 })];
    const r = await checkLeagues(new JupiterClient({ baseUrl: fake.url, timeoutMs: 500 }), cfg);
    await fake.stop();
    expect(r.map(x => [x.slug, x.found])).toEqual([["epl", true], ["zzz", false]]);
  });
});

describe("Jupiter client pacing", () => {
  it("spaces requests to the plan's rate", async () => {
    const fake = new FakeJupiter();
    await fake.start();
    const j = new JupiterClient({ baseUrl: fake.url, timeoutMs: 500, maxRps: 20 });
    const t0 = Date.now();
    await Promise.all([1, 2, 3, 4, 5].map(() => j.eventsPage(null, 0)));
    await fake.stop();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(180); // 4 gaps of 50 ms
  });
});

describe("Shipped registry", () => {
  const leaguesOf = (slug: string) => [...new Set(loadTeamRegistry().teams.find(t => t.slug === slug)?.entries.map(e => e.league))].sort();
  it("puts one Team's league, cup and Champions League entries on one record", () => {
    expect(leaguesOf("arsenal-fc")).toEqual(["epl", "ucl"]);
    expect(leaguesOf("fc-barcelona")).toEqual(["cdr", "lal"]);
  });
  it("allowlists the cups the registry reads", () => {
    const slugs = loadSlateConfig().leagues.map(l => l.slug);
    expect(slugs).toEqual(expect.arrayContaining(["efl", "cdr", "ucl"]));
  });
});
