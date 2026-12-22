/**
 * The Streamer console's endpoint on the Crank. Every write carries a message the Streamer's wallet signed;
 * the desk checks it. Reads are public and never include a Stream's one-time code.
 *   POST /streams              { wallet, message, signature }  register (message from buildRegisterMessage)
 *   POST /streams/:id/verify   {}                              re-check the code or the Pump.fun creator
 *   POST /open                 { wallet, message, signature }  ask for a market (message from buildOpenMessage)
 *   GET  /streams                                              { streams: [...], syntheticMarkets: [account] }  open markets; synthetic Streamers, labelled, only while that feature is on, but
 *                                                              every synthetic market's account always
 *   GET  /plan/:streamId                                       fork only: the live plans, their terms, Kora's fee payer
 *   POST /kora/submit          { wallet, transaction }          fork only: vet the Streamer-signed opening, Kora signs and sends
 */
import { createServer, type Server } from "node:http";
import type { BroadcastCatalog } from "./broadcast.ts";
import type { KoraPort } from "./kora.ts";
import { vetOpening } from "./kora.ts";
import type { ForkPlan, StreamDesk, StreamRecord } from "./streams.ts";

/** What each leg of a plan is opened with. Up or down has no inputs; a pair's thresholds and seed prices come from a planner reading the opening Reading. */
export type LegTerms = { marketId: string; thresholdLamports: string; initialPriceBps: number };
export type ForkConfig = {
  kora: KoraPort;
  /** Kora's signer address: the fee payer of every opening. */
  feePayer: string;
  /** The one lookup table a pair needs. */
  lookupTable?: { address: string; addresses: string[] };
  /** `null` when the pair is not offered (no feed, thin Reading, under the $50 floor). Absent: pairs are not offered here. */
  pairTerms?: (plan: ForkPlan) => Promise<LegTerms[] | null>;
};

const publicView = (desk: StreamDesk, s: StreamRecord) => {
  const { code: _code, ...rest } = s;
  return { ...rest, openMarkets: desk.openMarkets(s.id) };
};

export async function startStreamerServer(c: { port: number; desk: StreamDesk; allowedOrigin: string; fork?: ForkConfig; broadcast?: BroadcastCatalog; /** Present only while the synthetic Streamer is on: lists it. Nothing here can open one. */ synthetic?: { now(): number } }): Promise<Server> {
  const server = createServer(async (req, res) => {
    const cors = { "access-control-allow-origin": c.allowedOrigin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "cache-control": "no-store" };
    const send = (status: number, body?: unknown) => void res.writeHead(status, { ...cors, "content-type": "application/json" }).end(body === undefined ? undefined : JSON.stringify(body));
    if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
    const path = (req.url ?? "").split("?")[0];
    try {
      if (req.method === "GET" && path === "/streams") {
        const streams = c.desk.list();
        const listings = await c.broadcast?.listings(streams.map(s => s.id));
        const synthetics = (c.synthetic && (await c.broadcast?.synthetics(c.synthetic.now()))) ?? [];
        return send(200, { streams: [...streams.map(s => ({ ...publicView(c.desk, s), markets: listings?.get(s.id) })), ...synthetics], syntheticMarkets: (await c.broadcast?.syntheticMarkets()) ?? [] });
      }
      const overlay = /^\/broadcast\/([\w-]{1,80})$/.exec(path);
      if (req.method === "GET" && overlay && c.broadcast) {
        const stream = await c.broadcast.stream(overlay[1]);
        return stream ? send(200, stream) : send(404, { error: "Unknown Stream" });
      }
      const shared = /^\/(market|referral)\/(0|[1-9]\d{0,19})$/.exec(path);
      if (req.method === "GET" && shared && c.broadcast) {
        const market = await c.broadcast.market(shared[2]);
        if (!market) return send(404, { error: "Unknown market" });
        if (shared[1] === "market") return send(200, market);
        // A synthetic market has no Streamer to attribute anyone to.
        return "streamer" in market ? send(200, { marketId: shared[2], streamer: market.streamer }) : send(404, { error: "Unknown market" });
      }
      const plan = /^\/plan\/([\w-]+)$/.exec(path);
      if (req.method === "GET" && plan) {
        if (!c.fork) return send(501, { error: "Streamer-signed markets are not enabled here" });
        const plans = c.desk.forkPlans(plan[1]);
        const out = await Promise.all(
          plans.map(async p => {
            const pair = p.legs.length === 2;
            const terms = pair ? await c.fork!.pairTerms?.(p).catch(() => null) ?? null : p.legs.map(l => ({ marketId: l.marketId, thresholdLamports: "0", initialPriceBps: 0 }));
            return { plan: p, terms, ...(terms ? {} : { reason: "Above a market cap is not offered for this coin right now." }) };
          }),
        );
        return send(200, { plans: out, feePayer: c.fork.feePayer, lookupTable: c.fork.lookupTable ?? null });
      }
      if (req.method === "POST") {
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 8192) return send(413, { error: "too large" });
        }
        let body: Record<string, unknown>;
        try {
          body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          return send(400, { error: "bad json" });
        }
        const signed = typeof body.wallet === "string" && typeof body.message === "string" && typeof body.signature === "string";
        if (path === "/streams") {
          if (!signed) return send(400, { error: "wallet, message and signature are required" });
          const r = await c.desk.registerSigned(body as { wallet: string; message: string; signature: string });
          return r.registered ? send(201, r) : send(409, r);
        }
        if (path === "/open") {
          if (!signed) return send(400, { error: "wallet, message and signature are required" });
          const r = await c.desk.request(body as { wallet: string; message: string; signature: string });
          return send(r.opened ? 200 : 409, r);
        }
        if (path === "/kora/submit") {
          if (!c.fork) return send(501, { error: "Streamer-signed markets are not enabled here" });
          if (typeof body.wallet !== "string" || typeof body.transaction !== "string") return send(400, { error: "wallet and transaction are required" });
          const reasons: string[] = [];
          for (const p of c.desk.forkPlansOf(body.wallet)) {
            const v = await vetOpening(body.transaction, { wallet: body.wallet, feePayer: c.fork.feePayer, plan: p });
            if (!v.ok) {
              reasons.push(v.reason);
              continue;
            }
            try {
              return send(200, await c.fork.kora.signAndSend(body.transaction));
            } catch (e) {
              return send(502, { error: `Kora could not send it: ${(e as Error).message}` });
            }
          }
          return send(422, { error: reasons[0] ?? "There is no opening planned for this wallet" });
        }
        const m = /^\/streams\/([\w-]+)\/verify$/.exec(path);
        if (m) return send(200, await c.desk.verify(m[1]));
      }
      send(404, { error: "not found" });
    } catch (e) {
      send(500, { error: String((e as Error).message) });
    }
  });
  await new Promise<void>(r => server.listen(c.port, r));
  return server;
}
