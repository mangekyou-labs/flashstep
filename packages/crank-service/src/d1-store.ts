/** Worker-side only. Host/boot come from the authenticated session, never from a job payload. */
import { HEARTBEAT_STALE_S, type HeartbeatStatus } from "./heartbeat.ts";
import type { PlannedJob, PairStore, PairInputs } from "./streamer-jobs.ts";
import type { TopUpSnapshot, TopUpStore } from "./keeper.ts";

export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ results: unknown[] }[]>;
}
type Lease = { host: string; boot: string; generation: number };
type Job = { request: string; plan: PlannedJob; version: number; due: number | null };
type Action = { market: string; action: "create" | "seed" | "settle" | "payout"; batch: number };
type Intent = { winner?: 1 | 2; signature: string; lastValidBlockHeight: string; finalized: boolean };

export function rehearsalStore(db: Database) {
  const query = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).bind(...args);
  const fresh = "beat >= unixepoch() - " + HEARTBEAT_STALE_S;
  const fence = `EXISTS (SELECT 1 FROM leadership WHERE host=? AND boot=? AND generation=? AND ${fresh})`;
  const token = (lease: Lease) => [lease.host, lease.boot, lease.generation];
  async function checked(stmt: Statement) {
    if ((await stmt.run()).meta.changes !== 1) throw new Error("Stale lease or conflicting state");
  }
  async function read(kind: string, key: string) {
    return (
      (await query("SELECT body FROM crank_record WHERE kind=? AND key=?", kind, key).first<{ body: string }>())?.body ?? null
    );
  }
  const insert = (lease: Lease, kind: string, key: string, body: string) =>
    query(`INSERT INTO crank_record SELECT ?,?,? WHERE ${fence} ON CONFLICT DO NOTHING`, kind, key, body, ...token(lease));
  const replace = (lease: Lease, kind: string, key: string, before: string, after: string) =>
    checked(
      query(
        `UPDATE crank_record SET body=? WHERE kind=? AND key=? AND body=? AND ${fence}`,
        after,
        kind,
        key,
        before,
        ...token(lease),
      ),
    );
  async function immutable(lease: Lease, kind: string, key: string, body: string) {
    await checked(
      query(
        `INSERT INTO crank_record SELECT ?,?,? WHERE ${fence}
      ON CONFLICT(kind,key) DO UPDATE SET body=excluded.body WHERE body=excluded.body`,
        kind,
        key,
        body,
        ...token(lease),
      ),
    );
  }
  const actionKey = (a: Action) => JSON.stringify([a.market, a.action, a.batch]);
  return {
    async tick(host: string, boot: string, well: boolean, generation: number | null): Promise<Lease | null> {
      const heartbeat = query(
        `INSERT INTO host_health VALUES(?,?,unixepoch(),?)
        ON CONFLICT(host) DO UPDATE SET boot=excluded.boot,seen=excluded.seen,well=excluded.well`,
        host,
        boot,
        +well,
      );
      // A process that lost a renewal must observe the loss before attempting a new acquisition.
      const change = !well
        ? query(
            "UPDATE leadership SET beat=NULL,host=NULL,boot=NULL WHERE host=? AND boot=? AND generation=?",
            host,
            boot,
            generation,
          )
        : generation === null
          ? query(
              `UPDATE leadership SET host=?,boot=?,beat=unixepoch(),generation=generation+1
              WHERE beat IS NULL OR NOT (${fresh}) RETURNING generation`,
              host,
              boot,
            )
          : query(
              `UPDATE leadership SET beat=unixepoch() WHERE host=? AND boot=? AND generation=? AND ${fresh} RETURNING generation`,
              host,
              boot,
              generation,
            );
      const [, result] = await db.batch([heartbeat, change]);
      const row = result.results[0] as { generation: number } | undefined;
      return row ? { host, boot, generation: row.generation } : null;
    },
    async read(): Promise<HeartbeatStatus> {
      const rows = await db
        .prepare("SELECT h.*,l.host AS leader,l.beat FROM host_health h CROSS JOIN leadership l")
        .all<{ host: string; seen: number; well: number; leader: string | null; beat: number | null }>();
      return {
        hosts: Object.fromEntries(rows.results.map((r) => [r.host, r.seen])),
        unwell: Object.fromEntries(rows.results.map((r) => [r.host, !r.well])),
        leaderHost: rows.results[0]?.leader ?? null,
        leaderBeatAt: rows.results[0]?.beat ?? null,
      };
    },
    async reserve(request: string, mint: string, synthetic = true) {
      return (
        (
          await query(
            "INSERT INTO rehearsal(request,mint,synthetic) VALUES(?,?,?) ON CONFLICT DO NOTHING",
            request,
            mint,
            +synthetic,
          ).run()
        ).meta.changes === 1
      );
    },
    cancelReservation: (request: string) =>
      checked(query("UPDATE rehearsal SET finished=1 WHERE request=? AND plan IS NULL AND finished=0", request)),
    publish(request: string, plan: PlannedJob, due: number) {
      return checked(
        query(
          `UPDATE rehearsal SET plan=?,due=?,version=1
        WHERE request=? AND mint=? AND synthetic=? AND plan IS NULL AND finished=0`,
          JSON.stringify(plan),
          due,
          request,
          plan.job.mint,
          +(plan.synthetic === true),
        ),
      );
    },
    async load(request: string): Promise<Job | null> {
      const row = await query(
        "SELECT request,plan,version,due FROM rehearsal WHERE request=? AND plan IS NOT NULL",
        request,
      ).first<Omit<Job, "plan"> & { plan: string }>();
      return row && { ...row, plan: JSON.parse(row.plan) };
    },
    async due() {
      return (
        await db
          .prepare("SELECT request FROM rehearsal WHERE finished=0 AND due<=unixepoch() ORDER BY due LIMIT 32")
          .all<{ request: string }>()
      ).results.map((r) => r.request);
    },
    // Only after finalized reconciliation, pass null to retire the job without deleting its claim data.
    advance(lease: Lease, job: Job, due: number | null) {
      return checked(
        query(
          `UPDATE rehearsal SET due=?,finished=?,version=version+1
        WHERE request=? AND version=? AND plan IS NOT NULL AND finished=0 AND ${fence}`,
          due,
          +(due === null),
          job.request,
          job.version,
          ...token(lease),
        ),
      );
    },
    async claimWindow(request: string, host: string, window: number) {
      const key = JSON.stringify([request, host, window]);
      return (
        (
          await query(
            `INSERT INTO crank_record SELECT 'window',?, CAST(unixepoch()+300 AS TEXT) FROM rehearsal
        WHERE request=? AND finished=0 AND due<=unixepoch() ON CONFLICT(kind,key) DO UPDATE SET body=excluded.body WHERE CAST(body AS INTEGER)<=unixepoch()`,
            key,
            request,
          ).run()
        ).meta.changes === 1
      );
    },
    pairs(lease: Lease): PairStore {
      return {
        load: async (id) => JSON.parse((await read("pair", id)) ?? "null"),
        save: (id, pair) => immutable(lease, "pair", id, JSON.stringify(pair)),
      };
    },
    saveInputs: (lease: Lease, id: string, inputs: PairInputs) =>
      immutable(lease, "inputs", id, JSON.stringify({ ...inputs, quoteLamports: String(inputs.quoteLamports) })),
    async inputs(id: string): Promise<PairInputs | null> {
      const body = await read("inputs", id);
      if (!body) return null;
      const value = JSON.parse(body);
      return { ...value, quoteLamports: BigInt(value.quoteLamports) };
    },
    topUps(lease: Lease): TopUpStore {
      const load = async (market: string) => decode(await read("split", market));
      return {
        load,
        async capture(s) {
          if (
            s.slot === null ||
            !s.batchSize ||
            !Number.isSafeInteger(s.batchSize) ||
            s.batchSize < 1 ||
            s.holders.some((h) => h.paid > 0n && (h.done || h.signature))
          )
            throw new Error("Invalid initial Split");
          await checked(
            query(
              `INSERT INTO crank_record SELECT 'split',?,? WHERE ${fence}
            ON CONFLICT(kind,key) DO UPDATE SET body=CASE WHEN json_extract(body,'$.slot') IS NULL
            AND json_extract(body,'$.why')=json_extract(excluded.body,'$.why') THEN excluded.body ELSE body END`,
              s.market,
              encode(s),
              ...token(lease),
            ),
          );
          const current = await load(s.market);
          if (!current || current.slot === null || current.why !== s.why) throw new Error("Split mismatch");
          return current;
        },
        async save(s) {
          if (s.slot === null) return immutable(lease, "split", s.market, encode(s));
          const raw = await read("split", s.market);
          const old = decode(raw);
          if (
            !raw ||
            !old ||
            baseline(old) !== baseline(s) ||
            old.holders.some((h, i) => h.done && (!s.holders[i].done || s.holders[i].signature !== h.signature))
          )
            throw new Error("Invalid Split update");
          const paid = s.holders.filter((h) => h.paid > 0n);
          const previous = old.holders.filter((h) => h.paid > 0n);
          const size = s.batchSize;
          if (!size || size < 1) throw new Error("Missing Split batch size");
          for (let i = 0; i < paid.length; i += size) {
            const batch = paid.slice(i, i + size);
            if (!batch.some((h, j) => h.done && !previous[i + j].done)) continue;
            const key = actionKey({ market: s.market, action: "payout", batch: i / size });
            const receipt: Intent | null = JSON.parse((await read("intent", key)) ?? "null");
            if (!receipt?.finalized || batch.some((h) => !h.done || h.signature !== receipt.signature))
              throw new Error("Missing finalized payout receipt");
          }
          await replace(lease, "split", s.market, raw, encode(s));
        },
      };
    },
    async stage(lease: Lease, action: Action, signature: string, lastValidBlockHeight: bigint, winner?: 1 | 2) {
      // Only the winning insert authorizes a first send. Never replace an expired, ambiguous transfer.
      return checked(
        insert(
          lease,
          "intent",
          actionKey(action),
          JSON.stringify({
            winner,
            signature,
            lastValidBlockHeight: String(lastValidBlockHeight),
            finalized: false,
          }),
        ),
      );
    },
    async intent(action: Action): Promise<Intent | null> {
      return JSON.parse((await read("intent", actionKey(action))) ?? "null");
    },
    async confirm(lease: Lease, action: Action, signature: string) {
      const key = actionKey(action);
      const raw = await read("intent", key);
      if (!raw || JSON.parse(raw).signature !== signature) throw new Error("Unmatched receipt");
      await replace(lease, "intent", key, raw, JSON.stringify({ ...JSON.parse(raw), finalized: true }));
    },
  };
}

function encode(snapshot: TopUpSnapshot) {
  return JSON.stringify(snapshot, (_, v) => (typeof v === "bigint" ? String(v) : v));
}
function decode(raw: string | null): TopUpSnapshot | null {
  return raw === null ? null : JSON.parse(raw, (k, v) => (k === "shares" || k === "paid" ? BigInt(v) : v));
}
function baseline(s: TopUpSnapshot) {
  return JSON.stringify([
    s.market,
    s.why,
    s.slot,
    s.yesMint,
    s.batchSize,
    s.holders.map((h) => [h.owner, String(h.shares), String(h.paid)]),
  ]);
}
