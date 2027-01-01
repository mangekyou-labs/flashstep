function configured(env) {
  const tokens = [env.OPERATOR_TOKEN, env.HOST_A_TOKEN, env.HOST_B_TOKEN];
  return tokens.every(token => typeof token === "string" && /^[\w-]{32,128}$/.test(token))
    && new Set(tokens).size === 3 && env.HOST_A_URL !== env.HOST_B_URL
    && [env.HOST_A_URL, env.HOST_B_URL].every(url =>
      /^(https:\/\/[a-zA-Z0-9.-]+|http:\/\/127\.0\.0\.1:\d+)$/.test(url));
}

async function handle(request, env) {
  if (!configured(env)) return new Response(null, { status: 503 });
  if (request.headers.get("Authorization") !== "Bearer " + env.OPERATOR_TOKEN)
    return new Response(null, { status: 401 });
  const id = /^\/jobs\/([\w-]{1,64})$/.exec(new URL(request.url).pathname)?.[1];
  if (!id) return new Response(null, { status: 404 });
  const db = env.DB;
  const submit = request.method === "POST";
  if (submit) {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO probe_jobs(id, created_at) VALUES (?, ?)").bind(id, Date.now()),
      db.prepare(`INSERT OR IGNORE INTO probe_tasks(job, host, round, due_at)
        SELECT id, host, round, created_at + (round - 1) * 60000
        FROM probe_jobs CROSS JOIN (SELECT 'a' AS host UNION ALL SELECT 'b')
        CROSS JOIN (SELECT 1 AS round UNION ALL SELECT 2 UNION ALL SELECT 3)
        WHERE id = ?`).bind(id),
    ]);
  } else if (request.method !== "GET") return new Response(null, { status: 405 });
  const job = await db.prepare("SELECT * FROM probe_jobs WHERE id = ?").bind(id).first();
  if (!job) return new Response(null, { status: submit ? 409 : 404 });
  const { results } = await db.prepare("SELECT * FROM probe_tasks WHERE job = ? ORDER BY round, host").bind(id).all();
  const tasks = results.map(task => ({ ...task, report: JSON.parse(task.report) }));
  return Response.json({ ...job, tasks }, { status: submit ? 202 : 200, headers: { "Cache-Control": "no-store" } });
}

const leaseMs = 180000;

// Bound the decoded response even when the upstream omits Content-Length.
async function readReport(stream) {
  const reader = stream.getReader();
  const bytes = new Uint8Array(1024);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return bytes.subarray(0, length);
    if (length + value.byteLength > bytes.length) {
      await reader.cancel();
      throw new Error("Oversized probe report");
    }
    bytes.set(value, length);
    length += value.byteLength;
  }
}

async function dispatch(env, job, host, now) {
  // A concurrent tick can claim a different due round. It cannot claim this one again until expiry.
  const task = await env.DB.prepare(`UPDATE probe_tasks SET attempts = attempts + 1, lease_until = ?
    WHERE EXISTS (SELECT 1 FROM probe_jobs WHERE id = ? AND status = 'pending')
    AND rowid = (SELECT rowid FROM probe_tasks WHERE job = ? AND host = ?
      AND due_at <= ? AND report IS NULL AND lease_until <= ? AND attempts < 3
      ORDER BY round LIMIT 1) RETURNING round, attempts`).bind(now + leaseMs, job, job, host, now, now).first();
  if (!task) return;
  const { round, attempts } = task;
  const key = "HOST_" + host.toUpperCase();
  const path = `/probe/${host}/${job}/${round}/${attempts}/${now + leaseMs}`;
  let report = null;
  let error = "unreachable";
  try {
    const response = await fetch(env[key + "_URL"] + path, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(165000),
      headers: { Authorization: "Bearer " + env[key + "_TOKEN"] },
    });
    if (response.status !== 200) {
      error = "HTTP " + response.status;
      await response.body?.cancel();
    } else {
      error = "invalid report";
      const body = await readReport(response.body);
      const result = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
      if (result.host === host && result.job === job
          && result.round === round && result.attempt === attempts
          && /^[0-9a-f-]{36}$/.test(result.boot) && result.rss_bytes > 0
          && [result.rss_bytes, result.cpu_us, result.concurrent, result.received, result.work_ms]
            .every(Number.isSafeInteger)) {
        const { boot, concurrent, received, work_ms, rss_bytes, cpu_us } = result;
        report = JSON.stringify({ host, job, round, attempt: attempts, boot, concurrent, received,
          work_ms, rss_bytes, cpu_us, response_bytes: body.byteLength });
        error = null;
      }
    }
  } catch {
    // Keep transport errors generic: never store a raw error page or credentials.
  }
  const elapsed = Date.now() - now;
  await env.DB.prepare(`UPDATE probe_tasks SET report = ?, error = ?, elapsed_ms = ?, lease_until = ?
    WHERE job = ? AND host = ? AND round = ? AND attempts = ?`)
    .bind(report, error, elapsed, error && attempts < 3 ? now + 60000 : 0, job, host, round, attempts).run();
}

async function scheduled(_event, env) {
  if (!configured(env)) throw new Error("Invalid probe configuration");
  const db = env.DB;
  const job = await db.prepare("SELECT id FROM probe_jobs WHERE status = ?").bind("pending").first();
  if (!job) return;
  const now = Date.now();
  await Promise.all(["a", "b"].map(host => dispatch(env, job.id, host, now)));
  // A crashed invocation leaves a lease. Let it expire before declaring the last attempt lost.
  await db.prepare(`UPDATE probe_jobs SET status = CASE
    WHEN NOT EXISTS (SELECT 1 FROM probe_tasks WHERE job = id AND report IS NULL) THEN 'complete'
    WHEN EXISTS (SELECT 1 FROM probe_tasks WHERE job = id AND report IS NULL
      AND attempts >= 3 AND lease_until <= ?) THEN 'failed'
    ELSE 'pending' END
    WHERE id = ? AND status = 'pending'`).bind(Date.now(), job.id).run();
}

export default { fetch: handle, scheduled };
