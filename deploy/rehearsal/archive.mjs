// Offline rehearsal only. Never dispatch a job from an old volume or copy signed wire data.
import { readdir, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { readJobs } from "../../packages/crank-service/src/jobs-file.ts";

export async function archive(db, root) {
  const path = join(root, "jobs.json");
  if (!(await lstat(path)).isFile()) throw new Error("Expected jobs.json");
  const jobs = await readJobs(path);
  if (!jobs.length) throw new Error("Empty catalog");
  const ids = new Set();
  const rows = [];
  for (const [i, plan] of jobs.entries()) {
    const j = plan.job;
    for (const id of j.kind === "pair" ? [j.lowId, j.highId] : [j.marketId]) {
      const key = (plan.fork ? "fork" : "predict") + id;
      if (ids.has(key)) throw new Error("Duplicate market");
      ids.add(key);
    }
    rows.push(
      db
        .prepare("INSERT INTO rehearsal(request,mint,synthetic,plan,version,finished) VALUES(?,?,?,?,1,1)")
        .bind("archive-" + i, j.mint, Number(plan.synthetic === true), JSON.stringify(plan)),
    );
  }
  const records = [];
  for (const [dir, kind, pattern] of [
    ["pairs", "pair", /^pair-(\d+)\.json$/],
    ["pair-inputs", "legacy-input", /^([\w-]+)\.json$/],
    ["stream-splits", "marker", /^([1-9A-HJ-NP-Za-km-z]{32,44})$/],
    ["topups", "split", /^([1-9A-HJ-NP-Za-km-z]{32,44})\.json$/],
    ["topups/snapshots", "baseline", /^([1-9A-HJ-NP-Za-km-z]{32,44})\.json$/],
    ["topups/pending", "pending", /^(.+)$/],
  ]) {
    const folder = join(root, dir);
    const stat = await lstat(folder).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (!stat) continue;
    if (!stat.isDirectory()) throw new Error("Unexpected state directory");
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (dir === "topups" && entry.isDirectory() && ["snapshots", "pending"].includes(entry.name)) continue;
      const key = pattern.exec(entry.name)?.[1];
      if (!key || !entry.isFile()) throw new Error("Unexpected state file");
      if (kind === "pending") throw new Error("Reconcile signed payout records before import");
      const raw = await readFile(join(folder, entry.name), "utf8");
      let body = kind === "marker" ? true : JSON.parse(raw);
      if (kind === "split" || kind === "baseline") {
        if (body.market !== key || !Array.isArray(body.holders) || body.slot === null) throw new Error("Uncaptured Split");
        for (const h of body.holders) {
          for (const k of ["shares", "paid"]) {
            if (typeof h[k] !== "string" || !/^\d+n?$/.test(h[k])) throw new Error("Invalid Split amount");
            h[k] = h[k].replace(/n$/, "");
          }
          if (kind === "split" && (h.done !== true || (BigInt(h.paid) > 0n && !h.signature)))
            throw new Error("Unverified payment");
        }
      }
      records.push([kind, key, JSON.stringify(body)]);
    }
  }
  for (const [kind, key] of records) {
    if ((kind === "baseline" || kind === "marker") && !records.some(([k, id]) => k === "split" && id === key))
      throw new Error("Missing published Split");
  }
  for (const r of records) rows.push(db.prepare("INSERT INTO crank_record(kind,key,body) VALUES(?,?,?)").bind(...r));
  await db.batch(rows);
  for (const [i, plan] of jobs.entries()) {
    const row = await db
      .prepare("SELECT plan FROM rehearsal WHERE request=? AND finished=1 AND due IS NULL")
      .bind("archive-" + i)
      .first();
    if (row?.plan !== JSON.stringify(plan)) throw new Error("Catalog mismatch");
  }
  for (const [kind, key, body] of records) {
    const row = await db.prepare("SELECT body FROM crank_record WHERE kind=? AND key=?").bind(kind, key).first();
    if (row?.body !== body) throw new Error("Payment archive mismatch");
  }
  return { jobs: jobs.length, markets: ids.size, records: records.length };
}
