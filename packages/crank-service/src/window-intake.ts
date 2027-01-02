import type { Database } from "./d1-store.ts";
import type { PlannedJob } from "./streamer-jobs.ts";
import { post } from "./window-post.ts";

type Target = { origin: string; token: string };
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9-]{36}$/.test(v);
const base58 = (v: unknown): v is string => typeof v === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);
const reply = (data: object) => Response.json(data, { headers: { "cache-control": "no-store" } });
const refuse = () => new Response(null, { status: 409 });

export async function intake(db: Database, hosts: Target[], body: Record<string, unknown>) {
  const { op, request, mint, grant } = body;
  if (op === "catalog") {
    const { results } = await db
      .prepare("SELECT plan FROM rehearsal WHERE plan IS NOT NULL ORDER BY rowid")
      .all<{ plan: string }>();
    const { results: records } = await db.prepare("SELECT kind,key,body FROM crank_record WHERE kind IN ('pair','split')").all();
    return reply({ plans: results.map((r) => JSON.parse(r.plan)), records });
  }
  if (!uuid(request)) return refuse();
  if (op === "prepare" && base58(mint)) {
    await db.prepare("UPDATE rehearsal SET finished=1 WHERE finished=0 AND plan IS NULL AND ready_until<=unixepoch()").run();
    const reserved = await db
      .prepare(
        `INSERT INTO rehearsal(request,mint,synthetic,ready_until)
      VALUES(?,?,1,unixepoch()+100) ON CONFLICT DO NOTHING`,
      )
      .bind(request, mint)
      .run();
    if (!reserved.meta.changes) return refuse();
    try {
      const results = await Promise.all(hosts.map((t) => post(t, "/ready", { session: request }, 90000)));
      if (
        results.length !== 2 ||
        results.some((r) => r.session !== request || !base58(r.resolver) || r.resolver !== results[0].resolver)
      )
        throw new Error();
      const ticket = crypto.randomUUID();
      const saved = await db
        .prepare(
          `UPDATE rehearsal SET grant_id=?,resolver=?,ready_until=unixepoch()+20
        WHERE request=? AND finished=0 AND plan IS NULL AND ready_until>unixepoch()`,
        )
        .bind(ticket, String(results[0].resolver), request)
        .run();
      return saved.meta.changes ? reply({ grant: ticket }) : refuse();
    } catch {
      await db.prepare("UPDATE rehearsal SET finished=1 WHERE request=? AND plan IS NULL").bind(request).run();
      return refuse();
    }
  }
  if (op !== "publish" || !uuid(grant)) return refuse();
  const plan = body.plan as PlannedJob;
  const j = plan.job;
  const now = Math.floor(Date.now() / 1000);
  if (
    plan.synthetic !== true ||
    plan.fork !== undefined ||
    plan.broadcast !== undefined ||
    plan.plan !== undefined ||
    j.kind !== "updown" ||
    j.windowMin !== 15 ||
    !base58(j.mint) ||
    j.streamId !== "synthetic-" + j.mint ||
    typeof j.coin !== "string" ||
    !/^\$?\w{1,16}$/.test(j.coin) ||
    typeof j.marketId !== "string" ||
    !/^(0|[1-9]\d{0,19})$/.test(j.marketId) ||
    BigInt(j.marketId) > 0xffff_ffff_ffff_ffffn ||
    !Number.isSafeInteger(j.startPinnedAt) ||
    Math.abs(j.startPinnedAt - now - 120) > 10 ||
    plan.endPinnedAt !== j.startPinnedAt + 930 ||
    plan.lookbacks.length !== 2 ||
    plan.lookbacks.some(
      (l, i) =>
        !base58(l.market) ||
        l.market !== plan.lookbacks[0].market ||
        l.mint !== j.mint ||
        l.pinnedAt !== (i ? plan.endPinnedAt : j.startPinnedAt),
    )
  )
    return refuse();
  const saved = await db
    .prepare(
      `UPDATE rehearsal SET plan=?,version=1,due=unixepoch(),grant_id=NULL,ready_until=NULL
     WHERE request=? AND grant_id=? AND ready_until>unixepoch() AND mint=? AND finished=0 AND plan IS NULL
     AND NOT EXISTS(SELECT 1 FROM rehearsal WHERE plan IS NOT NULL AND
       (json_extract(plan,'$.job.marketId')=? OR json_extract(plan,'$.job.lowId')=? OR json_extract(plan,'$.job.highId')=?))`,
    )
    .bind(JSON.stringify(plan), request, grant, j.mint, j.marketId, j.marketId, j.marketId)
    .run();
  return saved.meta.changes ? reply({ request }) : refuse();
}
