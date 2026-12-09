/**
 * The Slate service: one poller for everyone. Jupiter is called on a schedule set by the Games'
 * states (and the Games Traders hold), never by how many browsers are connected.
 * `tick()` runs whatever is due at the clock's time; the server calls it every second.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ChainHub, type ChainHubOptions } from "./chain-hub.ts";
import type { SlateConfig, TeamRegistry } from "./config.ts";
import type { JupEvent, JupiterClient } from "./jupiter.ts";
import { createOrderProxy, type EligibilityLookup } from "./orders.ts";
import { beginAt, gameDay, isFootball, qualifies, toGame, type SlateGame, type Tracked } from "./slate.ts";

export type SlatePayload = {
  now: number; // server clock, unix s, so browsers can take an offset
  day: { start: number; end: number };
  games: SlateGame[];
  /** Per source: stale when a Game that matters (live or held) is past twice its target. */
  sources: { prices: { stale: boolean }; scores: { stale: boolean } };
};

export type SlateServiceOptions = {
  jupiter: JupiterClient;
  config: SlateConfig;
  registry: TeamRegistry;
  /** Clock in ms. Tests pass a fake one. */
  clock?: () => number;
  allowedOrigin?: string;
  chain?: ChainHubOptions;
  /** The Game order proxy. Absent: no /game routes. */
  orders?: { baseUrl?: string; apiKey?: string; eligibility: EligibilityLookup };
};

const SUGGESTED_TTL_S = 60;
const PUBKEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type Client = { res: ServerResponse; held: Set<string> };

export class SlateService {
  private readonly o: SlateServiceOptions;
  private readonly tracked = new Map<string, Tracked>();
  /** Events a browser said it holds that turned out not to be football. Never carried or polled again. */
  private readonly notFootball = new Set<string>();
  private readonly heldSeen = new Map<string, number>(); // id -> last asked (unix s), from polling clients
  private readonly clients = new Set<Client>();
  private readonly suggestions = new Map<string, { at: number; ids: string[] }>(); // by wallet
  private lastList = -Infinity;
  private lastFast = -Infinity;
  private lastSlow = -Infinity;
  private busy = false;
  private lastSent = "";
  private lastSentAt = -Infinity;
  private server?: Server;
  private readonly chain: ChainHub;
  private orderProxy?: ReturnType<typeof createOrderProxy>;

  constructor(o: SlateServiceOptions) {
    this.o = o;
    this.chain = new ChainHub(o.chain ?? { feed: undefined, programs: { positions: "", markets: "", readings: "" }, ownerOf: () => null });
    if (o.orders)
      this.orderProxy = createOrderProxy({
        ...o.orders,
        marketOnSlate: id => this.marketOnSlate(id),
        now: this.nowS,
      });
  }

  private nowS = (): number => Math.floor((this.o.clock ?? Date.now)() / 1000);

  /* ---------- polling ---------- */

  private heldIds(now: number): Set<string> {
    const ids = new Set<string>();
    for (const c of this.clients) for (const id of c.held) ids.add(id);
    for (const [id, at] of this.heldSeen) {
      if (now - at > this.o.config.heldTtlSecs) this.heldSeen.delete(id);
      else ids.add(id);
    }
    for (const id of this.notFootball) ids.delete(id); // a held position on another sport is not ours to show or poll
    return ids;
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = this.nowS();
      const c = this.o.config.cadenceSecs;
      if (now - this.lastList >= c.list) {
        this.lastList = now;
        await this.refreshList(now);
      }
      if (now - this.lastFast >= c.live) {
        this.lastFast = now;
        await this.refreshFast(now);
      }
      if (now - this.lastSlow >= c.upcoming) {
        this.lastSlow = now;
        await this.refreshSlow(now);
      }
      this.broadcast(false);
    } finally {
      this.busy = false;
    }
  }

  private put(e: JupEvent, now: number) {
    const prev = this.tracked.get(e.eventId);
    this.tracked.set(e.eventId, { ...prev, event: e, pricesAt: now });
  }

  /** The Slate list: allowlisted leagues, moneyline volume floor, this game day, plus carry-over. */
  private async refreshList(now: number) {
    const found: JupEvent[] = [];
    try {
      for (const filter of ["live", "upcoming"] as const) {
        for (let p = 0; p < this.o.config.listMaxPages; p++) {
          const r = await this.o.jupiter.eventsPage(filter, p);
          found.push(...r.events);
          if (!r.hasNext) break;
        }
      }
    } catch {
      return; // keep the last Slate; staleness shows it
    }
    const day = gameDay(now, this.o.config.gameDayStartUtcHour);
    const keep = new Set<string>();
    for (const e of found) {
      if (!qualifies(e, this.o.config)) continue;
      const k = beginAt(e);
      if (e.isLive || (k >= day.start && k < day.end)) {
        this.put(e, now);
        keep.add(e.eventId);
      }
    }
    const held = this.heldIds(now);
    for (const [id, t] of [...this.tracked]) {
      if (keep.has(id) || held.has(id)) continue;
      const g = toGame(t, now, this.o.config, this.o.registry);
      const k = beginAt(t.event);
      const inDay = k >= day.start && k < day.end;
      // Live Games stay past the boundary until Full time; anything else outside the day goes.
      if (!g || (!inDay && g.phase !== "inplay")) this.tracked.delete(id);
    }
  }

  private isFast(t: Tracked, now: number, held: Set<string>): boolean {
    const g = toGame(t, now, this.o.config, this.o.registry);
    if (!g) return false;
    if (held.has(g.id)) return true;
    return g.phase === "inplay" || g.phase === "fulltime" || (g.phase === "scheduled" && g.kickoffAt <= now);
  }

  /** Live or held Games (and Games past kickoff, which may have just gone live): events and scores. */
  private async refreshFast(now: number) {
    const held = this.heldIds(now);
    const ids = new Set<string>();
    for (const [id, t] of this.tracked) if (this.isFast(t, now, held)) ids.add(id);
    for (const id of held) ids.add(id);
    if (ids.size === 0) return;
    await this.fetchEvents([...ids], now);
    const started = [...ids].filter(id => {
      const t = this.tracked.get(id);
      return t && toGame(t, now, this.o.config, this.o.registry)?.phase !== "resolved" && beginAt(t.event) <= now + 3600;
    });
    if (started.length === 0) return;
    try {
      const scores = await this.o.jupiter.scores(started);
      const byId = new Map(scores.map(s => [s.eventId, s]));
      for (const id of started) {
        const t = this.tracked.get(id);
        if (!t) continue;
        const s = byId.get(id);
        t.scoresAt = now; // the source answered, even if it has nothing for this Game yet
        if (s) t.score = s;
        const g = toGame(t, now, this.o.config, this.o.registry);
        if (g?.phase === "fulltime" && t.fulltimeAt === undefined) t.fulltimeAt = now;
      }
    } catch {
      /* scoresAt stays put, so the scores go stale */
    }
  }

  private async refreshSlow(now: number) {
    const held = this.heldIds(now);
    const ids = [...this.tracked]
      .filter(([id, t]) => !held.has(id) && !this.isFast(t, now, held) && toGame(t, now, this.o.config, this.o.registry)?.phase === "scheduled")
      .map(([id]) => id);
    await this.fetchEvents(ids, now);
  }

  private async fetchEvents(ids: string[], now: number) {
    for (const id of ids) {
      try {
        const e = await this.o.jupiter.event(id);
        if (!isFootball(e)) {
          this.notFootball.add(id);
          this.tracked.delete(id);
          continue;
        }
        this.put(e, now);
      } catch {
        /* keep the old copy; its pricesAt stops advancing */
      }
    }
  }

  /* ---------- the payload ---------- */

  snapshot(): SlatePayload {
    const now = this.nowS();
    const day = gameDay(now, this.o.config.gameDayStartUtcHour);
    const held = this.heldIds(now);
    const games: SlateGame[] = [];
    for (const t of this.tracked.values()) {
      const g = toGame(t, now, this.o.config, this.o.registry);
      if (g) games.push(g);
    }
    games.sort((a, b) => a.kickoffAt - b.kickoffAt || a.id.localeCompare(b.id));
    const matters = games.filter(g => g.phase === "inplay" || g.phase === "fulltime" || held.has(g.id));
    return {
      now,
      day,
      games,
      sources: {
        prices: { stale: matters.some(g => g.pricesStale) },
        scores: { stale: matters.some(g => g.scoresStale) },
      },
    };
  }

  /** Jupiter's suggestions for a wallet, kept to Games on the Slate. Cached a minute per wallet. */
  async suggestedFor(pubkey: string): Promise<string[]> {
    const now = this.nowS();
    let hit = this.suggestions.get(pubkey);
    if (!hit || now - hit.at >= SUGGESTED_TTL_S) {
      let ids: string[] = [];
      try {
        ids = await this.o.jupiter.suggested(pubkey);
      } catch {
        /* no suggestions this minute; the rail falls through to the top Games */
      }
      hit = { at: now, ids };
      this.suggestions.set(pubkey, hit);
      if (this.suggestions.size > 5000) this.suggestions.delete(this.suggestions.keys().next().value!);
    }
    const onSlate = new Set(this.snapshot().games.map(g => g.id));
    return hit.ids.filter(id => onSlate.has(id));
  }

  /** A market of a Game on the Slate, with when its price was last fetched. */
  private marketOnSlate(marketId: string): { pricesAt: number } | undefined {
    for (const t of this.tracked.values()) if (t.event.markets?.some(m => m.marketId === marketId)) return { pricesAt: t.pricesAt };
    return undefined;
  }

  /* ---------- HTTP ---------- */

  private broadcast(force: boolean) {
    if (this.clients.size === 0) return;
    const p = this.snapshot();
    const body = JSON.stringify({ ...p, now: 0 });
    const due = p.now - this.lastSentAt >= this.o.config.sseKeepaliveSecs;
    if (!force && body === this.lastSent && !due) return;
    this.lastSent = body;
    this.lastSentAt = p.now;
    const msg = `event: slate\ndata: ${JSON.stringify(p)}\n\n`;
    for (const c of this.clients) this.writeStream(c.res, msg);
  }

  private writeStream(res: ServerResponse, msg: string) {
    // A slow or disconnected client can reconnect rather than accumulating an unbounded queue.
    if (res.writableLength > 256 * 1024) res.destroy();
    else if (!res.destroyed) res.write(msg);
  }

  private heldFrom(url: URL): string[] {
    return (url.searchParams.get("held") ?? "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 50);
  }

  private handle = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    const cors = { "access-control-allow-origin": this.o.allowedOrigin ?? "*" };
    const json = (code: number, body: unknown, extra: Record<string, string> = {}) => {
      res.writeHead(code, { "content-type": "application/json", ...cors, ...extra });
      res.end(JSON.stringify(body));
    };
    if (url.pathname.startsWith("/game/") && this.orderProxy) {
      // Cookies need a named origin, never "*".
      const ccors = { ...(this.o.allowedOrigin ? { "access-control-allow-origin": this.o.allowedOrigin, "access-control-allow-credentials": "true", vary: "Origin" } : {}) };
      if (req.method === "OPTIONS") {
        res.writeHead(204, { ...ccors, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" });
        return void res.end();
      }
      const send = (code: number, body: unknown, extra: Record<string, string> = {}) => {
        res.writeHead(code, { "content-type": "application/json", ...ccors, ...extra });
        res.end(JSON.stringify(body));
      };
      return void this.orderProxy(req, res, url, send).then(done => done || send(404, { error: "not found" }));
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, { ...cors, "access-control-allow-methods": "GET" });
      return void res.end();
    }
    if (url.pathname === "/slate") {
      const now = this.nowS();
      for (const id of this.heldFrom(url)) this.heldSeen.set(id, now);
      return json(200, this.snapshot(), { "cache-control": "public, max-age=5" });
    }
    if (url.pathname === "/stream") {
      const client: Client = { res, held: new Set(this.heldFrom(url)) };
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", connection: "keep-alive", ...cors });
      this.clients.add(client);
      res.write(`event: slate\ndata: ${JSON.stringify(this.snapshot())}\n\n`);
      const requestedWallet = url.searchParams.get("wallet");
      const remove = this.chain.addClient({
        wallet: requestedWallet && PUBKEY.test(requestedWallet) ? requestedWallet : undefined,
        send: msg => this.writeStream(res, msg),
      });
      res.on("close", () => {
        remove();
        this.clients.delete(client);
      });
      return;
    }
    const sg = /^\/suggested\/([^/]+)$/.exec(url.pathname);
    if (sg) {
      if (!PUBKEY.test(sg[1])) return json(400, { error: "not a public key" });
      return void this.suggestedFor(sg[1]).then(ids => json(200, { ids }, { "cache-control": "private, max-age=60" }));
    }
    if (url.pathname === "/teams") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const teams = this.o.registry.teams.filter(t => !q || [t.name, ...t.aliases].some(n => n.toLowerCase().includes(q)));
      return json(200, { teams });
    }
    if (url.pathname === "/health") return json(200, { ok: true });
    json(404, { error: "not found" });
  };

  listen(port: number): Promise<number> {
    this.server = createServer(this.handle);
    return new Promise((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, () => {
        this.server!.off("error", reject);
        this.chain.start();
        resolve((this.server!.address() as { port: number }).port);
      });
    });
  }

  close(): Promise<void> {
    this.chain.stop();
    for (const c of this.clients) c.res.end();
    this.clients.clear();
    this.server?.closeAllConnections();
    return new Promise(resolve => (this.server ? this.server.close(() => resolve()) : resolve()));
  }
}
