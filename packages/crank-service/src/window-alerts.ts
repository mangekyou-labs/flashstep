import { type Database, rehearsalStore } from "./d1-store.ts";
import { HEARTBEAT_STALE_S } from "./heartbeat.ts";
import { RESOLVE_DEADLINE_S, type Notifier } from "./alerts.ts";

// A minute tick can overlap another invocation. Lease delivery and retry failures on the next tick.
export async function monitor(db: Database, notify: Notifier, now = Math.floor(Date.now() / 1000)) {
  const store = rehearsalStore(db);
  let failed = false;
  for (const request of await store.due()) {
    const job = await store.load(request);
    if (!job?.plan.synthetic || job.due === null || job.plan.job.kind !== "updown") continue;
    const health = await store.read();
    const issues = new Map<string, string>();
    // A plan may wait for its first minute tick. Start the stale clock on dispatch.
    const first = await db
      .prepare("SELECT min(issued) AS at FROM crank_session WHERE request=?")
      .bind(request)
      .first<{ at: number | null }>();
    if (first?.at != null && now > first.at + HEARTBEAT_STALE_S) {
      for (const host of ["a", "b"]) {
        if ((health.hosts[host] ?? 0) < Math.max(job.due, now - HEARTBEAT_STALE_S) || health.unwell?.[host])
          issues.set(host, "host " + host + " heartbeat stale or RPC unhealthy");
      }
      if ((health.leaderBeatAt ?? 0) < Math.max(job.due, now - HEARTBEAT_STALE_S)) issues.set("lead", "no healthy leader");
    }
    const market = job.plan.lookbacks[0].market;
    if (now >= job.plan.job.startPinnedAt - 30 && !(await store.intent({ market, action: "create", batch: 0 }))?.finalized)
      issues.set("opening", "opening unconfirmed at the start of sampling");
    if (now > job.plan.endPinnedAt + RESOLVE_DEADLINE_S) issues.set("late", "settlement or Split payments overdue");
    for (const issue of ["a", "b", "lead", "opening", "late"]) {
      const detail = issues.get(issue);
      if (!detail) {
        await db.prepare("DELETE FROM incidents WHERE request=? AND issue=?").bind(request, issue).run();
        continue;
      }
      const claim = await db
        .prepare(
          `INSERT INTO incidents(request,issue,retry) SELECT ?,?,unixepoch()+45
        WHERE EXISTS(SELECT 1 FROM rehearsal WHERE request=? AND finished=0)
        ON CONFLICT(request,issue) DO UPDATE SET retry=excluded.retry WHERE incidents.retry<=unixepoch()`,
        )
        .bind(request, issue, request)
        .run();
      if (!claim.meta.changes) continue;
      try {
        await notify("Devnet Crank market " + job.plan.job.marketId + " — " + detail);
        await db.prepare("UPDATE incidents SET retry=NULL WHERE request=? AND issue=?").bind(request, issue).run();
      } catch {
        failed = true;
        await db.prepare("UPDATE incidents SET retry=0 WHERE request=? AND issue=?").bind(request, issue).run();
      }
    }
  }
  if (failed) throw new Error("Operator notification failed");
}
