import { rehearsalStore, type Database } from "./d1-store.ts";

type Host = "a" | "b";
type Target = { origin: string; token: string };
type Env = { DB: Database; HOST_A_URL: string; HOST_B_URL: string; HOST_A_TOKEN: string; HOST_B_TOKEN: string };
type Message = Record<string, unknown>;
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const id = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v);
const reject = (status: number) => new Response(null, { status });
function valid(t: Target) {
  try {
    const url = new URL(t.origin);
    return (
      url.origin === t.origin &&
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")) &&
      typeof t.token === "string" &&
      /^[\w-]{32,128}$/.test(t.token)
    );
  } catch {
    return false;
  }
}
function targets(e: Env) {
  const a = { origin: e.HOST_A_URL, token: e.HOST_A_TOKEN };
  const b = { origin: e.HOST_B_URL, token: e.HOST_B_TOKEN };
  if (!valid(a) || !valid(b) || a.token === b.token || a.origin === b.origin) throw new Error("Invalid rehearsal endpoints");
  return { a, b };
}
export async function post(target: Target, path: string, data: Message, ms = 5000) {
  if (!valid(target)) throw new Error("Untrusted destination");
  const r = await fetch(target.origin + path, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(ms),
    headers: { authorization: "Bearer " + target.token, "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok) {
    await r.body?.cancel();
    throw new Error("Rehearsal request refused: " + r.status);
  }
  return (await r.json()) as Message;
}

export async function message(request: Request, token: string): Promise<Message | null> {
  if (
    request.method !== "POST" ||
    request.headers.get("authorization") !== "Bearer " + token ||
    request.headers.get("content-type") !== "application/json" ||
    !request.body
  )
    return null;
  const reader = request.body.getReader();
  const data = new Uint8Array(2048);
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
  if (results.some((r) => r.status === "rejected")) throw new Error("Crank dispatch failed");
}

export async function callback(request: Request, env: Env) {
  try {
    const path = new URL(request.url).pathname;
    if (path !== "/a" && path !== "/b") return reject(404);
    const host: Host = path === "/a" ? "a" : "b";
    const body = await message(request, targets(env)[host].token);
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
      AND EXISTS(SELECT 1 FROM rehearsal r WHERE r.request=crank_session.request AND r.finished=0)
      RETURNING request,expires`,
    )
      .bind(boot, host, session, seq, boot)
      .first<{ request: string; expires: number }>();
    if (!claim) return reject(409);
    const store = rehearsalStore(env.DB);
    const job = await store.load(claim.request);
    if (!job || job.due === null || !job.plan.synthetic || job.plan.job.kind !== "updown" || job.plan.job.windowMin !== 15)
      return reject(409);
    const reply = (data: Message) => Response.json(data, { headers: { "cache-control": "no-store" } });
    if (op === "claim") return reply({ ...claim, plan: job.plan });
    if (generation !== null && (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation <= 0))
      return reject(400);
    if (op === "tick" && typeof body.well === "boolean") {
      const lease = await store.tick(host, boot, body.well, generation);
      return reply({ generation: lease?.generation ?? null });
    }
    if (!generation) return reject(403);
    const lease = { host, boot, generation };
    const { action, batch, signature, height } = body;
    if (action !== "create" && action !== "seed" && action !== "settle" && action !== "payout") return reject(400);
    if (typeof batch !== "number" || !Number.isSafeInteger(batch) || batch < 0 || (action !== "payout" && batch !== 0))
      return reject(400);
    const key = { market: job.plan.lookbacks[0].market, action, batch } as const;
    if (op === "intent") return reply({ intent: await store.intent(key) });
    if (typeof signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) return reject(400);
    if (op === "stage" && typeof height === "string" && /^\d{1,20}$/.test(height))
      await store.stage(lease, key, signature, BigInt(height));
    else if (op === "confirm") await store.confirm(lease, key, signature);
    else return reject(400);
    return reply({ ok: true });
  } catch {
    return reject(409);
  }
}

export default { fetch: callback, scheduled: (_event: unknown, env: Env) => schedule(env) };
