import { intake } from "./window-intake.ts";
import { monitor } from "./window-alerts.ts";
import { telegramNotifier } from "./alerts.ts";
import { post, valid } from "./window-post.ts";
import type { TopUpSnapshot } from "./keeper.ts";
import { d1Budget } from "../../kora-gateway/src/d1-budget.ts";
import { rehearsalStore, type Database } from "./d1-store.ts";

type Host = "a" | "b";
type Target = { origin: string; token: string };
type Env = {
  STREAMER_TOKEN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  GATEWAY_TOKEN?: string;
  SPONSOR_LIMITS?: string;
  DB: Database;
  HOST_A_URL: string;
  HOST_B_URL: string;
  HOST_A_TOKEN: string;
  HOST_B_TOKEN: string;
};
type Message = Record<string, unknown>;
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const id = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v);
const reject = (status: number) => new Response(null, { status });
function targets(e: Env) {
  const a = { origin: e.HOST_A_URL, token: e.HOST_A_TOKEN };
  const b = { origin: e.HOST_B_URL, token: e.HOST_B_TOKEN };
  const credentials = [a.token, b.token, e.GATEWAY_TOKEN, e.STREAMER_TOKEN].filter((v) => v !== undefined);
  if (new Set(credentials).size !== credentials.length) throw new Error("Reused service credential");
  if (!valid(a) || !valid(b) || a.token === b.token || a.origin === b.origin) throw new Error("Invalid rehearsal endpoints");
  return { a, b };
}
export async function message(request: Request, token: string, max = 2048): Promise<Message | null> {
  if (
    request.method !== "POST" ||
    request.headers.get("authorization") !== "Bearer " + token ||
    request.headers.get("content-type") !== "application/json" ||
    !request.body
  )
    return null;
  const reader = request.body.getReader();
  const data = new Uint8Array(max);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > data.length) {
      await reader.cancel();
      return null;
    }
    data.set(value, size);
    size += value.length;
  }
  const body = JSON.parse(new TextDecoder().decode(data.subarray(0, size)));
  return body && typeof body === "object" && !Array.isArray(body) ? body : null;
}

// A session is claimable once. The host fetches the stored plan over its configured return path.
async function dispatch(env: Env, host: Host, target: Target, request: string, window: number) {
  const session = crypto.randomUUID();
  const issued = await env.DB.prepare(
    `INSERT INTO crank_session(request,host,window,session,expires)
    SELECT request,?,?,?,unixepoch()+290 FROM rehearsal
    WHERE request=? AND finished=0 AND synthetic=1 AND due<=unixepoch()
    AND json_extract(plan,'$.job.kind')='updown' AND json_extract(plan,'$.job.windowMin')=15
    AND unixepoch()<=json_extract(plan,'$.endPinnedAt')+600
    ON CONFLICT(request,host,window) DO UPDATE SET session=excluded.session,expires=excluded.expires
    WHERE crank_session.boot IS NULL AND crank_session.expires<=unixepoch()+230`,
  )
    .bind(host, window, session, request)
    .run();
  if (!issued.meta.changes) return;
  const ack = await post(target, "/dispatch", { session }, 299000);
  if (ack.session !== session) throw new Error("Missing host acknowledgement");
}

export async function schedule(env: Env) {
  const t = targets(env);
  const store = rehearsalStore(env.DB);
  const work: (() => Promise<void>)[] = [];
  const token = env.TELEGRAM_BOT_TOKEN,
    chatId = env.TELEGRAM_CHAT_ID;
  if (token && chatId) work.push(() => monitor(env.DB, telegramNotifier({ token, chatId })));
  for (const request of await store.due()) {
    const job = await store.load(request);
    if (!id(request) || !job?.plan.synthetic || job.due === null) continue;
    // Anchor four-minute windows to the plan, not the wall-clock minute boundary.
    if (job.plan.job.kind !== "updown") continue;
    const window = Math.floor((Date.now() / 1000 - job.plan.job.startPinnedAt + 120) / 240);
    if (window < 0) continue;
    for (const host of ["a", "b"] as const) work.push(() => dispatch(env, host, t[host], request, window));
  }
  const results = await Promise.allSettled(work.map((start) => start()));
  if (results.some((r) => r.status === "rejected")) throw new Error("Crank dispatch or notification failed");
}

export async function callback(request: Request, env: Env) {
  try {
    const path = new URL(request.url).pathname;
    if (path === "/streamer") {
      const token = env.STREAMER_TOKEN;
      if (!token || !/^[\w-]{32,128}$/.test(token) || [env.GATEWAY_TOKEN, env.HOST_A_TOKEN, env.HOST_B_TOKEN].includes(token))
        return reject(403);
      const body = await message(request, token);
      if (!body) return reject(401);
      if (body.op !== "catalog" && (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID)) return reject(503);
      return await intake(env.DB, Object.values(targets(env)), body);
    }
    if (path === "/gateway") {
      const token = env.GATEWAY_TOKEN;
      if (
        !token ||
        !/^[\w-]{32,128}$/.test(token) ||
        token === env.STREAMER_TOKEN ||
        token === env.HOST_A_TOKEN ||
        token === env.HOST_B_TOKEN
      )
        return reject(403);
      const body = await message(request, token);
      if (!body) return reject(401);
      const reply = (data: Message) => Response.json(data, { headers: { "cache-control": "no-store" } });
      if (body.op === "catalog") {
        const { results } = await env.DB.prepare("SELECT plan FROM rehearsal WHERE plan IS NOT NULL").all<{ plan: string }>();
        return reply({ plans: results.map((r) => JSON.parse(r.plan)) });
      }
      const { wallet, lamports, atas, message: digest, limits } = body;
      if (
        body.op !== "reserve" ||
        typeof wallet !== "string" ||
        !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet) ||
        typeof lamports !== "string" ||
        !/^\d{1,16}$/.test(lamports) ||
        typeof atas !== "number" ||
        typeof digest !== "string" ||
        !limits ||
        typeof limits !== "object"
      )
        return reject(400);
      const fixed = JSON.parse(env.SPONSOR_LIMITS ?? "null");
      for (const key of ["perWalletTxs", "demoTxs", "perWalletAtas", "demoLamports", "windowSecs"]) {
        if (fixed[key] !== (limits as Message)[key]) return reject(409);
      }
      if (typeof fixed.demoLamports !== "string" || !/^\d{1,16}$/.test(fixed.demoLamports)) return reject(409);
      const budget = d1Budget(env.DB, { ...fixed, demoLamports: BigInt(fixed.demoLamports) });
      const result = await budget.reserve(wallet, BigInt(lamports), atas, digest);
      return reply({ ok: result.ok });
    }
    if (path !== "/a" && path !== "/b") return reject(404);
    const host: Host = path === "/a" ? "a" : "b";
    const body = await message(request, targets(env)[host].token, 96000);
    if (!body) return reject(401);
    const { boot, session, seq, op, generation } = body;
    if (
      !uuid(boot) ||
      !uuid(session) ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      (seq === 0) !== (op === "claim")
    )
      return reject(400);
    // An exact sequence number makes retries fail closed, including after a Worker restart.
    const claim = await env.DB.prepare(
      `UPDATE crank_session SET boot=?,seq=seq+1
      WHERE host=? AND session=? AND seq=? AND (boot IS NULL OR boot=?) AND expires>unixepoch()
      AND (?=1 OR EXISTS(SELECT 1 FROM rehearsal r WHERE r.request=crank_session.request AND r.finished=0))
      RETURNING request,expires`,
    )
      .bind(boot, host, session, seq, boot, Number(op === "tick"))
      .first<{ request: string; expires: number }>();
    if (!claim) return reject(409);
    const store = rehearsalStore(env.DB);
    const job = await store.load(claim.request);
    if (job && job.due === null && op === "tick") return Response.json({ generation: null, finished: true });
    if (!job || job.due === null || !job.plan.synthetic || job.plan.job.kind !== "updown" || job.plan.job.windowMin !== 15)
      return reject(409);
    const reply = (data: Message) => Response.json(data, { headers: { "cache-control": "no-store" } });
    if (op === "claim") {
      const row = await env.DB.prepare("SELECT resolver FROM rehearsal WHERE request=?")
        .bind(job.request)
        .first<{ resolver: string | null }>();
      return reply({ ...claim, plan: job.plan, resolver: row?.resolver });
    }
    if (generation !== null && (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation <= 0))
      return reject(400);
    if (op === "tick" && typeof body.well === "boolean") {
      const lease = await store.tick(host, boot, body.well, generation);
      return reply({ generation: lease?.generation ?? null });
    }
    if (!generation) return reject(403);
    const lease = { host, boot, generation };
    const market = job.plan.lookbacks[0].market as TopUpSnapshot["market"];
    const splits = store.topUps(lease);
    const intent = (action: "create" | "settle" | "seed") => store.intent({ market, action, batch: 0 });
    const bothReady = async () => {
      const ready = await env.DB.prepare(
        `SELECT count(DISTINCT s.host) AS n FROM crank_session s JOIN host_health h ON s.host=h.host AND s.boot=h.boot
          WHERE s.request=? AND s.expires>unixepoch() AND h.well=1 AND h.seen>=unixepoch()-15`,
      )
        .bind(job.request)
        .first<{ n: number }>();
      return ready?.n === 2;
    };
    if (op === "progress") {
      return reply({
        ready: await bothReady(),
        create: await intent("create"),
        seed: await intent("seed"),
        settle: await intent("settle"),
      });
    }
    if (op === "finish") {
      const split = await splits.load(market);
      const settle = await intent("settle");
      const seed = await intent("seed");
      if (
        !(await intent("create"))?.finalized ||
        (seed && !seed.finalized) ||
        !settle?.finalized ||
        (split && (settle.winner !== 2 || split.slot === null || split.holders.some((h) => !h.done)))
      )
        return reject(409);
      await store.advance(lease, job, null);
      return reply({ ok: true });
    }
    const serialize = (snap: TopUpSnapshot | null) =>
      reply({ snapshot: JSON.stringify(snap, (_, v) => (typeof v === "bigint" ? String(v) : v)) });
    if (op === "load") return serialize(await splits.load(market));
    if (op === "capture" || op === "save") {
      if (typeof body.snapshot !== "string") return reject(400);
      const snap: TopUpSnapshot = JSON.parse(body.snapshot, (k, v) => (k === "paid" || k === "shares" ? BigInt(v) : v));
      if (snap.market !== market || !["tie", "thin"].includes(snap.why) || !Array.isArray(snap.holders)) return reject(400);
      if (snap.slot === null) {
        if (op !== "save" || snap.holders.length || snap.yesMint !== null) return reject(400);
      } else {
        const settlement = await intent("settle");
        if (!settlement?.finalized || settlement.winner !== 2 || !(await splits.load(market))) return reject(409);
        if (
          !Number.isSafeInteger(snap.slot) ||
          snap.slot < 0 ||
          snap.batchSize !== 6 ||
          typeof snap.yesMint !== "string" ||
          new Set(snap.holders.map((h) => h.owner)).size !== snap.holders.length ||
          snap.holders.some(
            (h) =>
              typeof h.owner !== "string" ||
              typeof h.done !== "boolean" ||
              h.shares <= 0n ||
              h.paid !== h.shares / 2n ||
              (h.paid === 0n && !h.done),
          )
        )
          return reject(400);
      }
      if (op === "capture") return serialize(await splits.capture!(snap));
      await splits.save(snap);
      return reply({ ok: true });
    }
    const { action, batch, signature, height, winner } = body;
    if (op === "stage" && (action === "settle" ? winner !== 1 && winner !== 2 : winner !== undefined)) return reject(400);
    if (action !== "create" && action !== "seed" && action !== "settle" && action !== "payout") return reject(400);
    if (typeof batch !== "number" || !Number.isSafeInteger(batch) || batch < 0 || (action !== "payout" && batch !== 0))
      return reject(400);
    const key = { market: job.plan.lookbacks[0].market, action, batch } as const;
    if (op === "intent") return reply({ intent: await store.intent(key) });
    if (typeof signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) return reject(400);
    if (op === "stage") {
      if (action === "create") {
        if (!(await bothReady()) || Date.now() / 1000 >= job.plan.job.startPinnedAt - 30) return reject(409);
      } else if (!(await intent("create"))?.finalized) return reject(409);
      if (action === "seed" && (await intent("settle"))) return reject(409);
      if (action === "settle") {
        const seed = await intent("seed");
        if ((seed && !seed.finalized) || (winner !== 2 && (await splits.load(market)))) return reject(409);
      }
      if (action === "payout") {
        const split = await splits.load(market);
        const settled = await intent("settle");
        if (!settled?.finalized || settled.winner !== 2 || !split?.batchSize || split.slot === null) return reject(409);
        const next = split.holders.filter((h) => h.paid > 0n).findIndex((h) => !h.done);
        if (next < 0 || next !== batch * split.batchSize) return reject(409);
      }
    }
    if (op === "stage" && typeof height === "string" && /^\d{1,20}$/.test(height))
      await store.stage(lease, key, signature, BigInt(height), winner as 1 | 2 | undefined);
    else if (op === "confirm") await store.confirm(lease, key, signature);
    else return reject(400);
    return reply({ ok: true });
  } catch {
    return reject(409);
  }
}

export default { fetch: callback, scheduled: (_event: unknown, env: Env) => schedule(env) };
