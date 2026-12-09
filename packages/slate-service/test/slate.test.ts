import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SlateConfig, TeamRegistry } from "../src/config.ts";
import { JupiterClient, type JupEvent } from "../src/jupiter.ts";
import { SlateService, type SlatePayload } from "../src/service.ts";
import { basketball, ev, FakeJupiter } from "./fake-jupiter.ts";

const T0 = 1_796_724_000; // 2026-12-08T10:00:00Z; the game day runs 06:00 to 06:00
const DAY_START = 1_796_709_600;
const DAY_END = DAY_START + 86_400;

const config: SlateConfig = {
  leagues: [
    { slug: "epl", name: "Premier League" },
    { slug: "itsb", name: "Serie B" },
  ],
  volumeFloorUsd: 10_000,
  gameDayStartUtcHour: 6,
  cadenceSecs: { live: 5, upcoming: 30, list: 300 },
  requestTimeoutMs: 80,
  listMaxPages: 10,
  heldTtlSecs: 120,
  sseKeepaliveSecs: 5,
};
const registry: TeamRegistry = {
  teams: [
    { slug: "arsenal", name: "Arsenal", aliases: ["Arsenal FC"], entries: [{ league: "epl", abbr: "ars" }] },
    { slug: "chelsea", name: "Chelsea", aliases: [], entries: [{ league: "epl", abbr: "che" }] },
  ],
};

let fake: FakeJupiter;
let svc: SlateService;
let t: number;

beforeEach(async () => {
  fake = new FakeJupiter();
  await fake.start();
  t = T0;
  svc = new SlateService({
    jupiter: new JupiterClient({ baseUrl: fake.url, timeoutMs: config.requestTimeoutMs }),
    config,
    registry,
    clock: () => t * 1000,
  });
});
afterEach(async () => {
  await svc.close();
  await fake.stop();
});

const base = (port: number) => `http://127.0.0.1:${port}`;
async function slate(port: number, held = ""): Promise<SlatePayload> {
  return (await fetch(`${base(port)}/slate${held ? `?held=${held}` : ""}`)).json() as Promise<SlatePayload>;
}
async function advance(secs: number) {
  t += secs;
  await svc.tick();
}
const ids = (p: SlatePayload) => p.games.map(g => g.id).sort();

describe("Slate building", () => {
  it("keeps allowlisted leagues, moneyline volume at the floor and the current game day", async () => {
    fake.events = [
      ev({ id: "ok", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 + 3600 }),
      ev({ id: "other-league", slug: "idn1", home: "A", away: "B", beginAt: T0 + 3600 }),
      ev({ id: "thin", slug: "epl", home: "C", away: "D", beginAt: T0 + 3600, volume: 9_000 }),
      ev({ id: "floor", slug: "epl", home: "E", away: "F", beginAt: T0 + 3600, volume: 10_000 }),
      ev({ id: "tomorrow", slug: "epl", home: "G", away: "H", beginAt: DAY_END + 60 }),
      ev({ id: "yesterday", slug: "epl", home: "I", away: "J", beginAt: DAY_START - 60 }),
    ];
    const port = await svc.listen(0);
    await svc.tick();
    expect(ids(await slate(port))).toEqual(["floor", "ok"]);
  });

  it("shows three prices in cents, plain team names and the registry slug", async () => {
    fake.events = [ev({ id: "g", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 + 3600, prices: [64, 23, 15] })];
    const port = await svc.listen(0);
    await svc.tick();
    const [g] = (await slate(port)).games;
    expect(g).toMatchObject({
      home: "Arsenal",
      away: "Chelsea",
      league: "Premier League",
      prices: { home: 64, draw: 23, away: 15 },
      phase: "scheduled",
      homeSlug: "arsenal",
      awaySlug: "chelsea",
    });
    expect(JSON.stringify(g)).not.toMatch(/imageUrl|crest|logo/i);
  });

  it("parses the recorded Jupiter response", async () => {
    const rec = JSON.parse(readFileSync(new URL("./recorded/events-upcoming.json", import.meta.url), "utf8")) as { data: JupEvent[] };
    fake.events = rec.data;
    const port = await svc.listen(0);
    await svc.tick();
    const p = await slate(port);
    expect(p.games).toHaveLength(1); // Indonesia Liga 1 is not allowlisted; Serie B is, at $14.4k
    expect(p.games[0]).toMatchObject({
      home: "Benevento Calcio",
      away: "Calcio Padova",
      prices: { home: 64, draw: 23, away: 15 },
      kickoffAt: 1_796_729_400,
    });
  });

  it("carries a live Game past the boundary until Full time, then drops it", async () => {
    const kick = DAY_END - 3600; // 05:00 UTC
    fake.events = [ev({ id: "live", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: kick, isLive: true })];
    fake.scores = { live: { eventId: "live", score: "1-0", elapsed: "70", live: true } };
    t = kick + 1800;
    const port = await svc.listen(0);
    await svc.tick();
    await advance(300); // list refresh
    t = DAY_END + 600; // after 06:00 the next day
    await svc.tick();
    expect(ids(await slate(port))).toEqual(["live"]);
    fake.events = [ev({ id: "live", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: kick, isLive: false })];
    fake.scores = { live: { eventId: "live", score: "2-1", elapsed: "90", ended: true } };
    await advance(5);
    expect((await slate(port)).games[0]).toMatchObject({ phase: "fulltime", score: [2, 1] });
    await advance(300);
    expect(ids(await slate(port))).toEqual([]);
  });

  it("carries a held Game and reports its result once resolved", async () => {
    fake.events = [ev({ id: "held", slug: "idn1", home: "A", away: "B", beginAt: DAY_START - 7200, result: "away" })];
    const port = await svc.listen(0);
    await svc.tick();
    expect(ids(await slate(port))).toEqual([]);
    await slate(port, "held"); // a browser says it holds this Game
    await advance(5);
    const g = (await slate(port, "held")).games[0];
    expect(g).toMatchObject({ id: "held", phase: "resolved", result: "away" });
  });

  it("carries only football for a held event: a held non-football event is never on the Slate or polled again", async () => {
    fake.events = [basketball("nba1", DAY_START - 7200)];
    const port = await svc.listen(0);
    await svc.tick();
    await slate(port, "nba1");
    await advance(5);
    expect(ids(await slate(port, "nba1"))).toEqual([]);
    const n = fake.count("/events/nba1");
    await advance(20);
    await slate(port, "nba1");
    expect(fake.count("/events/nba1")).toBe(n);
  });

  it("reads minute and score for a live Game", async () => {
    fake.events = [ev({ id: "l", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 - 1800, isLive: true })];
    fake.scores = { l: { eventId: "l", score: "2-1", elapsed: "34", live: true } };
    const port = await svc.listen(0);
    await svc.tick();
    expect((await slate(port)).games[0]).toMatchObject({ phase: "inplay", minute: 34, score: [2, 1] });
  });
});

describe("Poll cadence and Jupiter load", () => {
  beforeEach(() => {
    fake.events = [
      ev({ id: "live", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 - 1800, isLive: true }),
      ev({ id: "later", slug: "epl", home: "C", away: "D", beginAt: T0 + 7200 }),
    ];
    fake.scores = { live: { eventId: "live", score: "0-0", elapsed: "30", live: true } };
  });

  it("polls live Games every 5 s, upcoming every 30 s and the Slate list every 5 min", async () => {
    await svc.tick();
    fake.calls = [];
    for (let i = 0; i < 300; i++) await advance(1);
    expect(fake.count("/events/live")).toBe(60);
    expect(fake.count("/events/later")).toBe(10);
    expect(fake.count("/events?")).toBe(2); // live and upcoming, one page each, once, at t+300
    expect(fake.count("/events/scores")).toBe(60);
  });

  it("makes the same Jupiter calls for 1 or 25 connected browsers", async () => {
    const port = await svc.listen(0);
    const run = async () => {
      fake.calls = [];
      for (let i = 0; i < 60; i++) await advance(1);
      return fake.calls.length;
    };
    await svc.tick();
    const alone = await run();
    const streams = await Promise.all(Array.from({ length: 25 }, () => fetch(`${base(port)}/stream`)));
    await Promise.all(Array.from({ length: 25 }, () => fetch(`${base(port)}/slate`).then(r => r.json())));
    const crowd = await run();
    expect(crowd).toBe(alone);
    await Promise.all(streams.map(s => s.body?.cancel()));
  });

  it("polls a Game many browsers hold once, not once per browser", async () => {
    fake.events.push(ev({ id: "held", slug: "idn1", home: "A", away: "B", beginAt: T0 + 9000 }));
    const port = await svc.listen(0);
    await svc.tick();
    await Promise.all(Array.from({ length: 20 }, () => slate(port, "held")));
    fake.calls = [];
    await advance(5);
    expect(fake.count("/events/held")).toBe(1);
  });
});

describe("SSE and the polling fallback", () => {
  it("pushes the Slate to a browser and again when a price moves", async () => {
    fake.events = [ev({ id: "l", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 - 1800, isLive: true, prices: [50, 25, 25] })];
    fake.scores = { l: { eventId: "l", score: "0-0", elapsed: "30", live: true } };
    const port = await svc.listen(0);
    await svc.tick();
    const res = await fetch(`${base(port)}/stream`);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const next = async (): Promise<SlatePayload> => {
      for (;;) {
        while (!buf.includes("\n\n")) {
          const part = await reader.read();
          if (part.done) throw new Error("SSE ended before the Slate arrived");
          buf += dec.decode(part.value, { stream: true });
        }
        const end = buf.indexOf("\n\n");
        const msg = buf.slice(0, end);
        buf = buf.slice(end + 2);
        if (msg.startsWith("event: slate\n")) return JSON.parse(msg.split("data: ")[1]) as SlatePayload;
      }
    };
    expect((await next()).games[0].prices.home).toBe(50);
    fake.events = [ev({ id: "l", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 - 1800, isLive: true, prices: [55, 22, 23] })];
    await advance(5);
    expect((await next()).games[0].prices.home).toBe(55);
    await reader.cancel();
  });

  it("serves the same Slate as cached JSON with a server clock", async () => {
    fake.events = [ev({ id: "g", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 + 3600 })];
    const port = await svc.listen(0);
    await svc.tick();
    const res = await fetch(`${base(port)}/slate`);
    expect(res.headers.get("cache-control")).toContain("max-age=5");
    expect(((await res.json()) as SlatePayload).now).toBe(T0);
  });

  it("searches the Team registry", async () => {
    const port = await svc.listen(0);
    const r = (await (await fetch(`${base(port)}/teams?q=arsen`)).json()) as { teams: { slug: string }[] };
    expect(r.teams.map(x => x.slug)).toEqual(["arsenal"]);
  });
});

describe("Jupiter's suggested events", () => {
  const PUB = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
  const ask = async (port: number, pub = PUB) => (await fetch(`${base(port)}/suggested/${pub}`)).json() as Promise<{ ids: string[] }>;

  it("returns Jupiter's suggestions for the wallet, filtered to the Slate and in Jupiter's order", async () => {
    fake.events = [
      ev({ id: "a", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 + 3600 }),
      ev({ id: "b", slug: "epl", home: "Everton", away: "Fulham", beginAt: T0 + 7200 }),
      ev({ id: "thin", slug: "epl", home: "Leeds", away: "Luton", beginAt: T0 + 7200, volume: 100 }), // under the volume floor
    ];
    fake.suggested = ["b", "thin", "politics-1", "a"];
    const port = await svc.listen(0);
    await svc.tick();
    expect((await ask(port)).ids).toEqual(["b", "a"]);
  });

  it("asks Jupiter once per wallet in a minute, however many times the browser asks", async () => {
    fake.events = [ev({ id: "a", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 + 3600 })];
    fake.suggested = ["a"];
    const port = await svc.listen(0);
    await svc.tick();
    await ask(port);
    await ask(port);
    await ask(port);
    expect(fake.count("/events/suggested/")).toBe(1);
    await ask(port, "7nYabs3uNXpLVRJfpdZJPnWQrsEcYoA1KQtT6RBBYzb9");
    expect(fake.count("/events/suggested/")).toBe(2);
    await advance(61);
    await ask(port);
    expect(fake.count("/events/suggested/")).toBe(3);
  });

  it("answers with no suggestions (not an error) when Jupiter fails or the pubkey is not one", async () => {
    fake.suggestedDown = true;
    const port = await svc.listen(0);
    await svc.tick();
    expect((await ask(port)).ids).toEqual([]);
    const bad = await fetch(`${base(port)}/suggested/not-a-key!`);
    expect(bad.status).toBe(400);
    expect(fake.count("/events/suggested/")).toBe(1);
  });
});

describe("Jupiter slow or down", () => {
  const live = () => {
    fake.events = [ev({ id: "l", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 - 1800, isLive: true })];
    fake.scores = { l: { eventId: "l", score: "1-1", elapsed: "50", live: true } };
  };

  it("keeps serving the last Slate and flags prices past twice their target when Jupiter is down", async () => {
    live();
    const port = await svc.listen(0);
    await svc.tick();
    fake.mode = "down";
    await advance(10);
    let p = await slate(port);
    expect(p.games[0]).toMatchObject({ pricesStale: false, score: [1, 1] });
    expect(p.sources).toEqual({ prices: { stale: false }, scores: { stale: false } });
    await advance(5); // 15 s after the last price: past twice the 5 s target
    p = await slate(port);
    expect(p.games[0]).toMatchObject({ pricesStale: true, scoresStale: true, pricesAt: T0 });
    expect(p.sources).toEqual({ prices: { stale: true }, scores: { stale: true } });
  });

  it("treats a slow Jupiter as down, and stays responsive", async () => {
    live();
    const port = await svc.listen(0);
    await svc.tick();
    fake.mode = "slow"; // answers after 300 ms, the service waits 80 ms
    await advance(5);
    await advance(11);
    const started = Date.now();
    const p = await slate(port);
    expect(Date.now() - started).toBeLessThan(200);
    expect(p.games[0].pricesStale).toBe(true);
  });

  it("flags scores alone when only the scores endpoint fails", async () => {
    live();
    const port = await svc.listen(0);
    await svc.tick();
    fake.scoresDown = true;
    await advance(5);
    await advance(5);
    await advance(5);
    const p = await slate(port);
    expect(p.sources).toEqual({ prices: { stale: false }, scores: { stale: true } });
    expect(p.games[0]).toMatchObject({ pricesStale: false, scoresStale: true });
  });

  it("recovers: fresh prices clear the flags", async () => {
    live();
    const port = await svc.listen(0);
    await svc.tick();
    fake.mode = "down";
    await advance(15);
    expect((await slate(port)).sources.prices.stale).toBe(true);
    fake.mode = "up";
    await advance(5);
    const p = await slate(port);
    expect(p.sources).toEqual({ prices: { stale: false }, scores: { stale: false } });
  });
});
