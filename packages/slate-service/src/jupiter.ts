/** Jupiter Prediction API client. Shapes follow recorded responses (see test/recorded). */

export type JupMarket = {
  marketId: string;
  status: string;
  result: string | null;
  title: string;
  sportsMarketType?: string | null;
  isTeamMarket?: boolean;
  pricing?: { buyYesPriceUsd?: number; sellYesPriceUsd?: number; volume?: number } | null;
  team?: { name?: string; abbreviation?: string | null; color?: string | null } | null;
};

export type JupEvent = {
  eventId: string;
  isLive: boolean;
  subcategory?: string;
  tags?: string[];
  metadata: { title: string; league?: string; closeTime?: string };
  volumeUsd?: string;
  beginAt: string; // unix seconds as a string
  markets?: JupMarket[];
};

export type JupScore = {
  eventId: string;
  score?: string | null; // "2-1"
  elapsed?: string | number | null;
  period?: string | null;
  live?: boolean;
  ended?: boolean;
  updatedAt?: string | number | null;
};

export type JupiterOptions = {
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  /** Requests per second our Jupiter plan allows (Free 1, Developer 10). 0 or absent: no pacing. */
  maxRps?: number;
  fetch?: typeof fetch;
};

const PAGE = 10;

export class JupiterClient {
  private readonly o: JupiterOptions;
  private nextSlot = 0;
  constructor(o: JupiterOptions) {
    this.o = o;
  }

  private async get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    if (this.o.maxRps) {
      const gap = 1000 / this.o.maxRps;
      const wait = Math.max(0, this.nextSlot - Date.now());
      this.nextSlot = Math.max(this.nextSlot, Date.now()) + gap;
      if (wait) await new Promise(r => setTimeout(r, wait));
    }
    const url = new URL(this.o.baseUrl.replace(/\/$/, "") + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await (this.o.fetch ?? fetch)(url, {
      headers: this.o.apiKey ? { "x-api-key": this.o.apiKey } : {},
      signal: AbortSignal.timeout(this.o.timeoutMs),
    });
    if (!res.ok) throw new Error(`Jupiter ${res.status} on ${path}`);
    return (await res.json()) as T;
  }

  /** One page of football events. `hasNext` says whether another page exists. */
  async eventsPage(filter: "upcoming" | "live" | null, page: number, tag = "soccer") {
    const r = await this.get<{ data: JupEvent[]; pagination?: { hasNext?: boolean } }>("/events", {
      category: "sports",
      tags: tag,
      ...(filter ? { filter } : {}),
      includeMarkets: "true",
      start: page * PAGE,
      end: (page + 1) * PAGE,
    });
    return { events: r.data ?? [], hasNext: r.pagination?.hasNext === true };
  }

  event(id: string): Promise<JupEvent> {
    return this.get<JupEvent>(`/events/${encodeURIComponent(id)}`, { includeMarkets: "true" });
  }

  /** Events Jupiter suggests for a wallet, from its past orders. Ids only, in Jupiter's order. */
  async suggested(pubkey: string): Promise<string[]> {
    const r = await this.get<{ data?: { eventId: string }[] }>(`/events/suggested/${encodeURIComponent(pubkey)}`);
    return (r.data ?? []).map(e => e.eventId);
  }

  async scores(ids: string[]): Promise<JupScore[]> {
    const out: JupScore[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const r = await this.get<{ data: JupScore[] }>("/events/scores", { eventIds: ids.slice(i, i + 100).join(",") });
      out.push(...(r.data ?? []));
    }
    return out;
  }

  /** Does any event carry this league slug as its subcategory? (Season-long events count.) */
  async leagueSeen(slug: string): Promise<{ found: boolean; league?: string }> {
    const r = await this.get<{ data: JupEvent[] }>("/events", {
      category: "sports",
      tags: slug,
      includeMarkets: "false",
      start: 0,
      end: PAGE,
    });
    const hit = (r.data ?? []).find(e => e.subcategory === slug);
    return { found: !!hit, league: hit?.metadata.league };
  }
}
