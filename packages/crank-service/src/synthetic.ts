/**
 * The operator's synthetic Streamer: opens an Up or down market with no Stream behind it, for a Devnet rehearsal.
 * It is a labelled stand-in, never evidence that anyone controls a Stream, so it stays out of StreamDesk (no
 * registration, verification or allowlist) and the jobs file is its only record.
 *   SYNTHETIC_STREAMER       exactly `devnet` turns it on; unset or empty is off; anything else refuses to start
 *   SYNTHETIC_STREAMER_RPC   a Devnet RPC, checked by genesis hash before each opening
 *   SYNTHETIC_STREAMER_PORT  the trigger's port on 127.0.0.1 (default 3501). Never publish it.
 * Trigger: POST /open { mint, coin, window } on that port, normally through `synthetic:open` (synthetic-open.ts).
 */
import { createServer, type Server } from "node:http";
import { isAddress } from "@solana/kit";
import type { ClusterVerdict } from "./devnet.ts";
import { planJob, SYNTHETIC_PREFIX, type PlannedJob } from "./streamer-jobs.ts";
import { validCoin } from "./streams.ts";

type Env = Record<string, string | undefined>;

export function syntheticPort(env: Env): number {
  const port = Number(env.SYNTHETIC_STREAMER_PORT || 3501);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SYNTHETIC_STREAMER_PORT is not a port");
  return port;
}

/** Null when off. Throws on any setting that is neither clearly off nor safely on. */
export function syntheticConfig(env: Env): { rpc: string; port: number } | null {
  if (!env.SYNTHETIC_STREAMER) return null;
  if (env.SYNTHETIC_STREAMER !== "devnet") throw new Error("SYNTHETIC_STREAMER must be `devnet`, or unset to turn it off");
  if (env.STREAMER_MODE === "fork") throw new Error("SYNTHETIC_STREAMER does not run with STREAMER_MODE=fork");
  if (!env.SYNTHETIC_STREAMER_RPC) throw new Error("SYNTHETIC_STREAMER needs SYNTHETIC_STREAMER_RPC");
  const port = syntheticPort(env);
  if (port === Number(env.PORT || 3500)) throw new Error("SYNTHETIC_STREAMER_PORT must differ from the public PORT");
  return { rpc: env.SYNTHETIC_STREAMER_RPC, port };
}

export type SyntheticResult =
  | { opened: true; id: string; marketId: string; startPinnedAt: number; endPinnedAt: number }
  | { opened: false; reason: "bad-request" | "limit" | "not-devnet"; message: string };

/** The whole input: a coin and a Window. Any other field is refused, so nothing can claim a URL, a wallet or `verified`. */
function parse(body: unknown): { mint: string; coin: string; window: 5 | 15 } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (Object.keys(body).sort().join() !== "coin,mint,window") return null;
  const { mint, coin, window } = body as Record<string, unknown>;
  if (typeof mint !== "string" || typeof coin !== "string" || !validCoin(mint, coin) || !isAddress(mint)) return null;
  return window === 5 || window === 15 ? { mint, coin, window } : null;
}

export function syntheticOpener(c: {
  cluster(): Promise<ClusterVerdict>;
  now(): number;
  ids: { next(): bigint };
  jobs(): Promise<PlannedJob[]>;
  append(job: PlannedJob): Promise<void>;
}): (body: unknown) => Promise<SyntheticResult> {
  const opening = new Set<string>();
  const no = (reason: "bad-request" | "limit" | "not-devnet", message: string): SyntheticResult => ({ opened: false, reason, message });
  const limit = () => no("limit", "This coin already has a synthetic Up or down market open");

  return async body => {
    const req = parse(body);
    if (!req) return no("bad-request", "Send exactly mint, coin (the ticker) and window (5 or 15)");
    const id = `${SYNTHETIC_PREFIX}${req.mint}`;
    // No await between the check and the reservation, so two requests can't both take the slot.
    if (opening.has(id)) return limit();
    opening.add(id);
    try {
      if ((await c.jobs()).some(p => p.job.streamId === id && p.endPinnedAt > c.now())) return limit();
      const cluster = await c.cluster();
      if (cluster !== "devnet") {
        return no("not-devnet", cluster === "wrong" ? "SYNTHETIC_STREAMER_RPC is not on Devnet" : "SYNTHETIC_STREAMER_RPC did not answer, so it can't be shown to be Devnet");
      }
      const planned = await planJob({ now: c.now(), choice: `updown-${req.window}`, stream: { id, mint: req.mint, coin: req.coin }, ids: c.ids });
      const { job } = planned;
      if (job.kind !== "updown") throw new Error("a synthetic market is always Up or down");
      await c.append({ ...planned, synthetic: true });
      return { opened: true, id, marketId: job.marketId, startPinnedAt: job.startPinnedAt, endPinnedAt: planned.endPinnedAt };
    } finally {
      opening.delete(id);
    }
  };
}

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i;
const STATUS = { "bad-request": 400, limit: 409, "not-devnet": 503 };

/** The trigger, on loopback only. It answers no browser: a page always sends its Origin, or its own Host after a DNS rebind. */
export async function startSyntheticServer(c: { port: number; open(body: unknown): Promise<SyntheticResult> }): Promise<Server> {
  const server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
    try {
      if (req.headers.origin !== undefined || !LOOPBACK_HOST.test(req.headers.host ?? "")) return send(403, { error: "Only the operator's command line may call this" });
      if (req.method !== "POST" || req.url !== "/open") return send(404, { error: "not found" });
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) return send(413, { error: "too large" });
      }
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return send(400, { error: "bad json" });
      }
      const r = await c.open(body);
      send(r.opened ? 200 : STATUS[r.reason], r);
    } catch (e) {
      send(500, { error: String((e as Error).message) });
    }
  });
  await new Promise<void>((ok, no) => server.once("error", no).listen(c.port, "127.0.0.1", ok));
  return server;
}
