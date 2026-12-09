/**
 * The Game order proxy: the only path to Jupiter orders. It builds nothing unless the Trader's region
 * tier is Full, the wallet isn't on the OFAC list and the one-time self-declaration is stored. The
 * Jupiter API key lives here and never reaches the browser. Positions are read through it in any tier
 * but Nothing. Buys re-quote from Jupiter at build time and refuse a cached price older than 30 s.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { REGION_CONFIG, tierFromHeaders, type RegionConfig, type Tier } from "./region.ts";

export type Eligibility = { wallet: string; via: "email" | "wallet"; ofac: boolean; gameAck: boolean };
/** Resolves the session cookie to the Trader's eligibility facts, or null when not signed in. */
export type EligibilityLookup = (cookie: string | undefined) => Promise<Eligibility | null>;

export type OrderProxyOptions = {
  baseUrl?: string;
  apiKey?: string;
  eligibility: EligibilityLookup;
  /** The Slate's cached view of a market: when its price was last fetched. Undefined if it isn't on the Slate. */
  marketOnSlate: (marketId: string) => { pricesAt: number } | undefined;
  now: () => number; // unix s
  regions?: RegionConfig;
  fetch?: typeof fetch;
};

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PUBKEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

class Refuse extends Error {
  status: number;
  reason: string;
  extra: Record<string, unknown>;
  constructor(status: number, reason: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.reason = reason;
    this.extra = extra;
  }
}

export function createOrderProxy(o: OrderProxyOptions) {
  const cfg = o.regions ?? REGION_CONFIG;
  const base = (o.baseUrl ?? "https://api.jup.ag/prediction/v1").replace(/\/$/, "");
  const doFetch = o.fetch ?? fetch;
  const headers = { "content-type": "application/json", ...(o.apiKey ? { "x-api-key": o.apiKey } : {}) };
  const posCache = new Map<string, { at: number; body: string }>();

  const jup = async (method: string, path: string, body?: unknown) => {
    const r = await doFetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    const text = await r.text();
    let json: unknown = {};
    try {
      json = JSON.parse(text);
    } catch {
      /* non-JSON upstream error */
    }
    return { ok: r.ok, status: r.status, json: json as Record<string, any> };
  };

  /** Tier, session and sanctions and declaration, in that order. Throws Refuse; returns the Trader. */
  async function gate(req: IncomingMessage): Promise<{ elig: Eligibility; tier: Tier }> {
    const tier = tierFromHeaders(req.headers);
    if (tier !== "full") throw new Refuse(403, "region", "Games aren't available in your region");
    const elig = await o.eligibility(req.headers.cookie);
    if (!elig) throw new Refuse(401, "signin", "Sign in first");
    if (elig.ofac) throw new Refuse(403, "wallet", "Games aren't available for this wallet");
    if (!elig.gameAck) throw new Refuse(403, "declaration", "Confirm the Game declaration first");
    return { elig, tier };
  }

  async function buildBuy(elig: Eligibility, b: Record<string, any>) {
    const t = cfg.trading;
    const marketId = String(b.marketId ?? "");
    const usd = Number(b.usd);
    const expected = Number(b.expectedPriceCents);
    const isYes = b.isYes === true;
    if (!marketId || !Number.isFinite(usd) || !Number.isFinite(expected) || typeof b.isYes !== "boolean") throw new Refuse(400, "bad-request", "marketId, isYes, usd and expectedPriceCents are required");
    const cached = o.marketOnSlate(marketId);
    if (!cached) throw new Refuse(404, "unknown-market", "That market isn't on the Slate");
    if (o.now() - cached.pricesAt > t.maxQuoteAgeSecs) throw new Refuse(409, "stale", "That price is out of date. Wait for a fresh one.");
    if (usd < t.minOrderUsd) throw new Refuse(400, "too-small", `The minimum order is $${t.minOrderUsd}`);
    if (elig.via === "email" && usd > t.maxOrderUsdEmailWallet) throw new Refuse(403, "cap", `Email wallets are capped at $${t.maxOrderUsdEmailWallet} a trade`);
    // Re-quote at build time: the price on the Trader's screen may be seconds old.
    const q = await jup("GET", `/markets/${encodeURIComponent(marketId)}`);
    if (!q.ok) throw new Refuse(502, "upstream", "Couldn't get a fresh price");
    if (q.json.status !== "open") throw new Refuse(409, "closed", "That market isn't open for trading");
    const micro = Number(isYes ? q.json.pricing?.buyYesPriceUsd : q.json.pricing?.buyNoPriceUsd);
    if (!Number.isFinite(micro) || micro <= 0) throw new Refuse(502, "upstream", "Couldn't get a fresh price");
    const priceCents = Math.round(micro / 10_000);
    if (micro / 10_000 > expected * (1 + t.slippageBps / 10_000)) throw new Refuse(409, "moved", "The price moved. Check the new price and try again.", { priceCents });
    const r = await jup("POST", "/orders", {
      ownerPubkey: elig.wallet, // always the session's wallet, never the request's
      marketId,
      isYes,
      isBuy: true,
      depositAmount: String(Math.round(usd * 1_000_000)),
      depositMint: USDC_MINT,
    });
    return { status: r.status, body: { ...r.json, quotedPriceCents: priceCents } };
  }

  async function buildSell(elig: Eligibility, b: Record<string, any>) {
    const pk = String(b.positionPubkey ?? "");
    if (!PUBKEY.test(pk)) throw new Refuse(400, "bad-request", "positionPubkey is required");
    const mine = await jup("GET", `/positions?ownerPubkey=${encodeURIComponent(elig.wallet)}`);
    const list = (mine.json.data ?? []) as { pubkey?: string }[];
    if (!mine.ok || !list.some(p => p.pubkey === pk)) throw new Refuse(404, "not-yours", "No such position for this wallet");
    const r = await jup("DELETE", `/positions/${pk}`, { ownerPubkey: elig.wallet });
    return { status: r.status, body: r.json };
  }

  async function buildClaim(elig: Eligibility, b: Record<string, any>) {
    const pk = String(b.positionPubkey ?? "");
    if (!PUBKEY.test(pk)) throw new Refuse(400, "bad-request", "positionPubkey is required");
    const mine = await jup("GET", `/positions?ownerPubkey=${encodeURIComponent(elig.wallet)}`);
    const list = (mine.json.data ?? []) as { pubkey?: string }[];
    if (!mine.ok || !list.some(p => p.pubkey === pk)) throw new Refuse(404, "not-yours", "No such position for this wallet");
    const r = await jup("POST", `/positions/${pk}/claim`, { ownerPubkey: elig.wallet });
    // Before the market settles Jupiter answers 400 "Market not settled yet": the screen shows that, not a failure.
    if (r.status === 400 && /not settled/i.test(String(r.json.error ?? r.json.message ?? ""))) throw new Refuse(409, "not-settled", "Polymarket hasn't settled this yet");
    return { status: r.status, body: r.json };
  }

  async function readJson(req: IncomingMessage): Promise<Record<string, any>> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      return {};
    }
  }

  /** Returns false when the path isn't ours. */
  return async function handle(req: IncomingMessage, res: ServerResponse, url: URL, send: (code: number, body: unknown, extra?: Record<string, string>) => void): Promise<boolean> {
    const post = req.method === "POST";
    try {
      if (post && url.pathname === "/game/orders") {
        const { elig } = await gate(req);
        const b = await readJson(req);
        const r = b.kind === "sell" ? await buildSell(elig, b) : b.kind === "claim" ? await buildClaim(elig, b) : b.kind === "buy" ? await buildBuy(elig, b) : (() => { throw new Refuse(400, "bad-request", "kind must be buy, sell or claim"); })();
        send(r.status, r.body, { "cache-control": "no-store" });
        return true;
      }
      if (post && url.pathname === "/game/execute") {
        const { elig } = await gate(req);
        const b = await readJson(req);
        if (typeof b.signedTransaction !== "string") throw new Refuse(400, "bad-request", "signedTransaction is required");
        const owner = b.context?.ownerPubkey;
        if (owner !== undefined && owner !== elig.wallet) throw new Refuse(403, "not-yours", "That order isn't for this wallet");
        const r = await jup("POST", "/execute", { signedTransaction: b.signedTransaction, ...(b.context ? { context: b.context } : {}) });
        send(r.status, r.json, { "cache-control": "no-store" });
        return true;
      }
      if (req.method === "GET" && url.pathname === "/game/positions") {
        if (tierFromHeaders(req.headers) === "nothing") throw new Refuse(403, "region", "Not available in your region");
        const owner = url.searchParams.get("ownerPubkey") ?? "";
        if (!PUBKEY.test(owner)) throw new Refuse(400, "bad-request", "ownerPubkey must be a public key");
        const hit = posCache.get(owner);
        if (hit && o.now() - hit.at < 3) return send(200, JSON.parse(hit.body)), true;
        const r = await jup("GET", `/positions?ownerPubkey=${owner}`);
        if (!r.ok) throw new Refuse(502, "upstream", "Positions are unavailable right now");
        posCache.set(owner, { at: o.now(), body: JSON.stringify(r.json) });
        if (posCache.size > 2000) posCache.delete(posCache.keys().next().value!);
        send(200, r.json);
        return true;
      }
    } catch (e) {
      if (e instanceof Refuse) {
        send(e.status, { error: e.message, reason: e.reason, ...e.extra });
        return true;
      }
      send(502, { error: "Games are unavailable right now", reason: "upstream" });
      return true;
    }
    return false;
  };
}
