import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import worker from "./worker.mjs";

// Run the Worker's SQL against SQLite, using the same migration as D1.
function database(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
  return {
    prepare(sql) {
      return { bind(...args) {
        const statement = db.prepare(sql);
        return {
          first: () => statement.get(...args),
          all: () => ({ results: statement.all(...args) }),
          run: () => statement.run(...args),
        };
      } };
    },
    batch: statements => statements.map(statement => statement.run()),
  };
}

function setup(t) {
  const env = {
    DB: database(t), OPERATOR_TOKEN: "o".repeat(32),
    HOST_A_TOKEN: "a".repeat(32), HOST_B_TOKEN: "b".repeat(32),
    HOST_A_URL: "http://127.0.0.1:40101", HOST_B_URL: "http://127.0.0.1:40102",
  };
  const request = (method, id = "rehearsal", token = env.OPERATOR_TOKEN) =>
    worker.fetch(new Request("https://probe.example/jobs/" + id, {
      method, headers: { authorization: "Bearer " + token },
    }), env);
  return { env, request, status: async () => (await request("GET")).json() };
}

test("only the operator can reserve one job, and retrying a submission preserves it", async t => {
  const { env, request, status } = setup(t);
  assert.equal((await request("POST", "bad", env.HOST_A_TOKEN)).status, 401);
  assert.equal((await request("POST", "bad.id")).status, 404);
  assert.equal((await request("POST")).status, 202);
  const job = await status();
  assert.equal(job.status, "pending");
  assert.equal(job.tasks.length, 6);
  assert.equal((await request("POST")).status, 202);
  assert.deepEqual(await status(), job);
  assert.equal((await request("POST", "other")).status, 409);
  assert.equal((await request("GET", "other")).status, 404);
});

async function serve(t, env, host) {
  const { createHost } = await import("./host.mjs");
  const key = "HOST_" + host.toUpperCase();
  const server = createHost(host, env[key + "_TOKEN"], 30);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  env[key + "_URL"] = "http://127.0.0.1:" + server.address().port;
  t.after(() => server.close());
  return server;
}

test("scheduled work survives host loss, retry and duplicate ticks after submission", async t => {
  const { env, request, status } = setup(t);
  const a = await serve(t, env, "a");
  await serve(t, env, "b");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tick = () => worker.scheduled({}, env);
  await request("POST");
  assert.ok((await status()).tasks.every(task => !task.attempts));
  await Promise.all([tick(), tick()]);
  const [first, second] = (await status()).tasks;
  assert.equal(first.attempts, 1);
  assert.equal(second.attempts, 1);
  assert.ok(first.report.rss_bytes > 0);
  await new Promise(resolve => a.close(resolve));
  t.mock.timers.tick(60000);
  await tick();
  const { tasks } = await status();
  assert.ok(tasks[2].error);
  assert.ok(tasks[3].report);
  await serve(t, env, "a");
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(60000);
    await tick();
  }
  const done = await status();
  assert.equal(done.status, "complete");
  assert.notEqual(first.report.boot, done.tasks[2].report.boot);
  assert.deepEqual(done.tasks.map(task => task.attempts), [1, 1, 2, 1, 1, 1]);
  await request("POST");
  await tick();
  assert.deepEqual(await status(), done);
  assert.equal((await request("POST", "other")).status, 202);
});

test("the host rejects unauthorized, expired, wrong-target and replayed requests", async t => {
  const { env } = setup(t);
  await serve(t, env, "a");
  const send = (path, token = env.HOST_A_TOKEN) => fetch(env.HOST_A_URL + path, {
    method: "POST", headers: { Authorization: "Bearer " + token },
  });
  const expiry = Date.now() + 60000;
  const path = "/probe/a/reservation/1/1/" + expiry;
  assert.equal((await send(path, env.OPERATOR_TOKEN)).status, 401);
  assert.equal((await send("/probe/b/reservation/1/1/" + expiry)).status, 404);
  assert.equal((await send("/probe/a/reservation/1/1/" + (Date.now() - 1))).status, 409);
  const reports = await Promise.all([send(path), send("/probe/a/reservation/2/1/" + expiry)]);
  const overlap = await Promise.all(reports.map(async response => (await response.json()).concurrent));
  assert.deepEqual(overlap.sort(), [1, 2]);
  assert.equal((await send(path)).status, 409);
});

test("three refused attempts stop the job and free the slot without another dispatch", async t => {
  const { env, request, status } = setup(t);
  await serve(t, env, "a");
  await serve(t, env, "b");
  env.HOST_A_TOKEN = "x".repeat(32);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await request("POST");
  for (let i = 0; i < 3; i++) {
    await worker.scheduled({}, env);
    t.mock.timers.tick(60000);
  }
  const job = await status();
  assert.equal(job.status, "failed");
  assert.equal(job.tasks[0].error, "HTTP 401");
  await worker.scheduled({}, env);
  assert.deepEqual(await status(), job);
  assert.equal((await request("POST", "next")).status, 202);
});

test("oversized streaming reports are cancelled before parsing", async t => {
  const { env, request, status } = setup(t);
  let cancelled = 0;
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(1025)); },
    pull(controller) { controller.close(); },
    cancel() { cancelled++; },
  }, { highWaterMark: 0 })));
  await request("POST");
  await worker.scheduled({}, env);
  assert.equal(cancelled, 2);
  assert.equal((await status()).tasks[0].error, "invalid report");
});
