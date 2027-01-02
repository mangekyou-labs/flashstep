import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { isAddress } from "@solana/kit";
import { syntheticId } from "@flashstep/predict-client";
import { LEAD_SECS, planJob, type PlannedJob } from "./streamer-jobs.ts";
import { validCoin } from "./streams.ts";
import { readJson } from "./read-json.ts";
import { post } from "./window-post.ts";
import type { TopUpStore, TopUpSnapshot } from "./keeper.ts";
import type { Action, Journal } from "./reconcile.ts";
import type { ClusterVerdict } from "./devnet.ts";

export type Window = {
  request: string;
  plan: PlannedJob;
  signal: AbortSignal;
  tick(well: boolean): Promise<boolean>;
  splits: TopUpStore;
  progress(): Promise<{ ready: boolean } & Record<"create" | "seed" | "settle", Awaited<ReturnType<Journal["intent"]>>>>;
  finish(): Promise<void>;
  journal(action: Action, batch?: number): Journal;
};

async function validate(plan: PlannedJob) {
  const j = plan.job;
  if (
    j.kind !== "updown" ||
    !isAddress(j.mint) ||
    !validCoin(j.mint, j.coin) ||
    !Number.isSafeInteger(j.startPinnedAt) ||
    !/^(0|[1-9]\d{0,19})$/.test(j.marketId) ||
    BigInt(j.marketId) > 0xffff_ffff_ffff_ffffn
  )
    throw new Error("Invalid plan");
  const expected = await planJob({
    now: j.startPinnedAt - LEAD_SECS,
    choice: "updown-15",
    stream: { mint: j.mint, coin: j.coin, id: syntheticId(j.mint) },
    ids: { next: () => BigInt(j.marketId) },
  });
  if (!isDeepStrictEqual(plan, { ...expected, synthetic: true })) throw new Error("Plan mismatch");
}

export function windowHost(c: {
  host: "a" | "b";
  token: string;
  origin: string;
  cluster(): Promise<ClusterVerdict>;
  resolver?: string;
  ready?(): Promise<string>;
  run(w: Window): Promise<void>;
}) {
  if (!/^[\w-]{32,128}$/.test(c.token)) throw new Error("Missing host token");
  const boot = crypto.randomUUID();
  let held: number | null = null;
  return createServer(async (req, res) => {
    const fail = (status: number) => res.writeHead(status).end();
    if (
      req.method !== "POST" ||
      (req.url !== "/dispatch" && req.url !== "/ready") ||
      req.headers.authorization !== "Bearer " + c.token
    )
      return fail(401);
    try {
      const input = await readJson(req);
      if (!input.ok) return fail(input.status);
      const body = input.body as { session: string };
      if (!body || Object.keys(body).length !== 1 || typeof body.session !== "string" || !/^[a-f0-9-]{36}$/.test(body.session))
        return fail(400);
      const session = body.session;
      if (req.url === "/ready") {
        if (!c.ready || (await c.cluster()) !== "devnet") return fail(503);
        const resolver = await c.ready();
        return res
          .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
          .end(JSON.stringify({ session, resolver }));
      }
      let seq = 0;
      let tail: Promise<unknown> = Promise.resolve();
      let generation: number | null = null;
      const call = (op: string, fields: Record<string, unknown> = {}) => {
        const send = tail.then(() => post(c, "/" + c.host, { session, boot, seq: seq++, op, ...fields }));
        tail = send;
        return send;
      };
      const claim = await call("claim");
      const plan = claim.plan as PlannedJob;
      await validate(plan);
      if (c.resolver !== undefined && claim.resolver !== c.resolver) return fail(409);
      if ((await c.cluster()) !== "devnet") return fail(503);
      const remaining = Number(claim.expires) * 1000 - Date.now() - 1000;
      if (!Number.isSafeInteger(remaining) || remaining < 1000 || remaining > 290000) return fail(409);
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), remaining);
      res.once("close", () => stop.abort());
      try {
        const shared = (op: string, snap?: TopUpSnapshot) => {
          if (!generation || stop.signal.aborted) throw new Error("No live lease");
          return call(op, {
            generation,
            snapshot: snap && JSON.stringify(snap, (_, v) => (typeof v === "bigint" ? String(v) : v)),
          });
        };
        const parse = (r: Record<string, unknown>) =>
          JSON.parse(String(r.snapshot), (k, v) => (k === "paid" || k === "shares" ? BigInt(v) : v));
        const run = c.run({
          splits: {
            load: async () => parse(await shared("load")),
            capture: async (s) => parse(await shared("capture", s)),
            save: async (s) => {
              await shared("save", s);
            },
          },
          progress: () => shared("progress") as ReturnType<Window["progress"]>,
          finish: async () => {
            await shared("finish");
          },
          request: String(claim.request),
          plan,
          signal: stop.signal,
          async tick(well) {
            if (stop.signal.aborted) throw new Error("Window closed");
            const result = await call("tick", { well, generation: held });
            if (result.finished === true) stop.abort();
            held = generation = result.generation as number | null;
            return generation !== null;
          },
          journal(action, batch = 0) {
            const lease = generation;
            const write = (op: string, fields: Record<string, unknown> = {}) => {
              if (!lease || lease !== generation || stop.signal.aborted) throw new Error("No live lease");
              return call(op, { action, batch, generation: lease, ...fields });
            };
            return {
              intent: async () => (await write("intent")).intent as Awaited<ReturnType<Journal["intent"]>>,
              stage: async (signature, height, winner) => {
                await write("stage", { signature, winner, height: String(height) });
              },
              confirm: async (signature) => {
                await write("confirm", { signature });
              },
            };
          },
        });
        await Promise.race([
          run,
          new Promise<void>((resolve) => stop.signal.addEventListener("abort", () => resolve(), { once: true })),
        ]);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ session }));
      } finally {
        clearTimeout(timer);
        stop.abort();
      }
    } catch {
      fail(409);
    }
  });
}
