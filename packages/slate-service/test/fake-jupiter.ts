/** A fake Jupiter Prediction API over real HTTP. Serves recorded-shape events, and can go slow or down. */
import { createServer, type Server } from "node:http";
import type { JupEvent, JupScore } from "../src/jupiter.ts";

export type FakeMode = "up" | "down" | "slow";

export class FakeJupiter {
  events: JupEvent[] = [];
  scores: Record<string, JupScore> = {};
  mode: FakeMode = "up";
  /** Fail only the scores endpoint. */
  scoresDown = false;
  slowMs = 300;
  /** Event ids Jupiter suggests for a wallet (`/events/suggested/{pubkey}`), in its order. */
  suggested: string[] = [];
  /** Fail only the suggestions endpoint. */
  suggestedDown = false;
  /** Every request path (with query) in arrival order. */
  calls: string[] = [];
  /** Order-building requests that reached Jupiter: method, path, x-api-key and JSON body. */
  built: { method: string; path: string; apiKey?: string; body: Record<string, unknown> }[] = [];
  /** Positions by owner for `GET /positions`. */
  positions: Record<string, unknown[]> = {};
  /** Overrides for a market's live quote (micro USD) and status, by marketId. Default: the event's own pricing. */
  quotes: Record<string, { buyYesPriceUsd?: number; buyNoPriceUsd?: number; status?: string }> = {};
  /** Override the answer to `POST /positions/{pk}/claim`, by position pubkey. */
  claimBody: Record<string, { status?: number; json: unknown }> = {};
  private server!: Server;
  url = "";

  async start() {
    this.server = createServer(async (req, res) => {
      const u = new URL(req.url ?? "/", "http://x");
      this.calls.push(u.pathname + u.search);
      if (this.mode === "slow") await new Promise(r => setTimeout(r, this.slowMs));
      if (this.mode === "down") {
        res.writeHead(503);
        return void res.end("down");
      }
      const send = (b: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(b));
      };
      if (u.pathname === "/events/scores") {
        if (this.scoresDown) {
          res.writeHead(503);
          return void res.end("down");
        }
        const ids = (u.searchParams.get("eventIds") ?? "").split(",");
        return send({ data: ids.map(i => this.scores[i]).filter(Boolean) });
      }
      if (u.pathname === "/events") {
        const tag = u.searchParams.get("tags");
        const filter = u.searchParams.get("filter");
        let list = this.events;
        if (tag && tag !== "soccer") list = list.filter(e => e.subcategory === tag);
        if (filter === "live") list = list.filter(e => e.isLive);
        if (filter === "upcoming") list = list.filter(e => !e.isLive);
        const start = Number(u.searchParams.get("start") ?? 0);
        const end = Number(u.searchParams.get("end") ?? 10);
        return send({ data: list.slice(start, end), pagination: { start, end, hasNext: end < list.length } });
      }
      const body = await new Promise<string>(r => {
        const c: Buffer[] = [];
        req.on("data", d => c.push(d));
        req.on("end", () => r(Buffer.concat(c).toString("utf8")));
      });
      const mq = /^\/markets\/([^/]+)$/.exec(u.pathname);
      if (mq && req.method === "GET") {
        const m = this.events.flatMap(e => e.markets ?? []).find(x => x.marketId === mq[1]);
        if (!m) {
          res.writeHead(404);
          return void res.end("{}");
        }
        const q = this.quotes[m.marketId] ?? {};
        const yes = q.buyYesPriceUsd ?? m.pricing?.buyYesPriceUsd ?? 0;
        return send({ marketId: m.marketId, status: q.status ?? m.status, pricing: { buyYesPriceUsd: yes, buyNoPriceUsd: q.buyNoPriceUsd ?? 1_000_000 - yes } });
      }
      if (u.pathname === "/orders" && req.method === "POST") {
        this.built.push({ method: "POST", path: "/orders", apiKey: String(req.headers["x-api-key"] ?? ""), body: JSON.parse(body) });
        return send({ transaction: "dHg=", txMeta: { blockhash: "b", lastValidBlockHeight: 1 }, execution: { context: { ownerPubkey: JSON.parse(body).ownerPubkey } }, order: { orderPubkey: "ord1", positionPubkey: "pos1" } });
      }
      const del = /^\/positions\/([^/]+)$/.exec(u.pathname);
      if (del && req.method === "DELETE") {
        this.built.push({ method: "DELETE", path: u.pathname, apiKey: String(req.headers["x-api-key"] ?? ""), body: body ? JSON.parse(body) : {} });
        return send({ transaction: "c2VsbA==", execution: { context: { sell: true } }, order: { orderPubkey: "ord2" } });
      }
      const claim = /^\/positions\/([^/]+)\/claim$/.exec(u.pathname);
      if (claim && req.method === "POST") {
        this.built.push({ method: "POST", path: u.pathname, apiKey: String(req.headers["x-api-key"] ?? ""), body: JSON.parse(body) });
        const b = this.claimBody[claim[1]];
        res.writeHead(b?.status ?? 200, { "content-type": "application/json" });
        return void res.end(JSON.stringify(b?.json ?? { transaction: "Y2xhaW0=", position: { positionPubkey: claim[1], payoutAmountUsd: "10000000" } }));
      }
      if (u.pathname === "/execute" && req.method === "POST") {
        this.built.push({ method: "POST", path: "/execute", apiKey: String(req.headers["x-api-key"] ?? ""), body: JSON.parse(body) });
        return send({ status: "Success", signature: "sig1" });
      }
      if (u.pathname === "/positions" && req.method === "GET") {
        return send({ data: this.positions[u.searchParams.get("ownerPubkey") ?? ""] ?? [], pagination: { hasNext: false } });
      }
      const sg = /^\/events\/suggested\/([^/]+)$/.exec(u.pathname);
      if (sg) {
        if (this.suggestedDown) {
          res.writeHead(503);
          return void res.end("down");
        }
        return send({ data: this.suggested.map(id => this.events.find(e => e.eventId === id) ?? { eventId: id, metadata: { title: "x" }, beginAt: "0", isLive: false }) });
      }
      const m = /^\/events\/([^/]+)$/.exec(u.pathname);
      if (m) {
        const e = this.events.find(x => x.eventId === m[1]);
        res.writeHead(e ? 200 : 404, { "content-type": "application/json" });
        return void res.end(JSON.stringify(e ?? { error: "not found" }));
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>(r => this.server.listen(0, r));
    this.url = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }

  stop() {
    this.server.closeAllConnections();
    return new Promise<void>(r => this.server.close(() => r()));
  }

  count(prefix: string): number {
    return this.calls.filter(c => c.startsWith(prefix)).length;
  }
}

type EvOpts = {
  id: string;
  slug: string;
  league?: string;
  home: string;
  away: string;
  homeAbbr?: string;
  awayAbbr?: string;
  beginAt: number;
  /** Moneyline volume in USD across the three markets. */
  volume?: number;
  /** YES cents: home, draw, away. */
  prices?: [number, number, number];
  isLive?: boolean;
  result?: "home" | "draw" | "away";
};

/** Same shape as the recorded Jupiter response (test/recorded/events-upcoming.json). */
/** A non-football event: a two-way moneyline with no Draw. */
export function basketball(id: string, beginAt: number): JupEvent {
  const e = ev({ id, slug: "nba", home: "Lakers", away: "Celtics", beginAt });
  return { ...e, tags: ["sports", "games", "basketball", "nba"], markets: [e.markets![0], e.markets![2]] };
}

export function ev(o: EvOpts): JupEvent {
  const vol = o.volume ?? 50_000;
  const p = o.prices ?? [45, 27, 28];
  const mk = (n: number, title: string, abbr: string | null, price: number, r: "home" | "draw" | "away") => ({
    marketId: `POLY-${o.id}-${n}`,
    status: o.result ? "closed" : "open",
    result: o.result ? (o.result === r ? "yes" : "no") : null,
    title,
    isTeamMarket: false,
    sportsMarketType: "moneyline",
    pricing: { buyYesPriceUsd: price * 10_000, sellYesPriceUsd: (price - 1) * 10_000, volume: Math.ceil(vol / 3) },
    team: abbr ? { name: title, abbreviation: abbr, color: "#112233" } : null,
  });
  return {
    eventId: o.id,
    isLive: o.isLive ?? false,
    subcategory: o.slug,
    tags: ["sports", "games", "soccer", o.slug],
    metadata: { title: `${o.home} vs. ${o.away}`, league: o.league ?? o.slug, closeTime: "" },
    volumeUsd: String(vol * 1_000_000),
    beginAt: String(o.beginAt),
    markets: [
      mk(0, o.home, o.homeAbbr ?? o.home.slice(0, 3).toLowerCase(), p[0], "home"),
      mk(1, "Draw", null, p[1], "draw"),
      mk(2, o.away, o.awayAbbr ?? o.away.slice(0, 3).toLowerCase(), p[2], "away"),
    ],
  };
}
