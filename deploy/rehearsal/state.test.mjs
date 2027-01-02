import { remoteState } from "../../packages/kora-gateway/src/remote.ts";
import { coldPlan, coldSample, recoverSplit, settleTie } from "../../packages/crank-service/test/cold-sampler.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rehearsalStore } from "../../packages/crank-service/src/d1-store.ts";
import { d1Budget } from "../../packages/kora-gateway/src/d1-budget.ts";
import { windowHost } from "../../packages/crank-service/src/window-host.ts";
import { reconcile } from "../../packages/crank-service/src/reconcile.ts";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { archive } from "./archive.mjs";
import { mkdir, writeFile } from "node:fs/promises";

const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.url)("miniflare");

async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "rehearsal-"));
  let mf;
  async function restart() {
    await mf?.dispose();
    mf = new Miniflare(
      convertV4MiniflareOptions({
        cf: false,
        name: "state",
        compatibilityDate: "2026-01-01",
        modules: true,
        script: "export default {fetch(){return new Response('ok')}}",
        d1Databases: ["DB"],
        resourcePersistencePath: dir,
        ...options,
      }),
    );
    return mf.getD1Database("DB");
  }
  t.after(async () => {
    await mf?.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const db = await restart();
  const schema = await readFile(new URL("./state.sql", import.meta.url), "utf8");
  for (const sql of schema.split(";")) if (sql.trim()) await db.prepare(sql).run();
  return { db, restart, worker: await mf.getWorker(), url: await mf.ready };
}

test("immutable plan, duplicate dispatch and host fencing", async (t) => {
  const { db, restart } = await fixture(t);
  const s = rehearsalStore(db);
  const [a, b] = await Promise.all(["a", "b"].map((h) => s.tick(h, h + "1", true, null)));
  assert.equal([a, b].filter(Boolean).length, 1);
  const leader = a ?? b;
  assert.equal((await s.read()).leaderHost, leader.host);
  assert.deepEqual(await s.tick(leader.host, leader.boot, true, leader.generation), leader);
  assert.equal(await s.tick(leader.host, "stale", true, leader.generation), null);
  const mint = "asset";
  assert.equal(await s.reserve("job", mint), true);
  assert.equal(await s.reserve("other", mint), false);
  const plan = {
    synthetic: true,
    job: {
      mint,
      marketId: "18446744073709551615",
      kind: "updown",
      streamId: "synthetic:test",
      coin: "coin",
      startPinnedAt: 120,
      windowMin: 15,
    },
    lookbacks: [120, 1050].map((pinnedAt) => ({ market: "m", mint, pinnedAt })),
    endPinnedAt: 1050,
  };
  await s.publish("job", plan, 1);
  await assert.rejects(s.publish("job", plan, 2));
  assert.deepEqual(await s.due(), ["job"]);
  const results = await Promise.all(["a", "b", "a"].map((h) => s.claimWindow("job", h, 0)));
  assert.equal(results.filter(Boolean).length, 2);
  const job = await s.load("job");
  assert.deepEqual(job.plan, plan);
  await db.prepare("UPDATE leadership SET beat=unixepoch()-16").run();
  await assert.rejects(s.advance(leader, job, null));
  const next = rehearsalStore(await restart());
  assert.deepEqual(await next.load("job"), job);
  const token = await next.tick("b", "b2", true, null);
  assert.ok(token.generation > leader.generation);
  await assert.rejects(next.advance(leader, job, null));
  await next.advance(token, job, 2);
  await assert.rejects(next.advance(token, job, null));
  await next.advance(token, await next.load("job"), null);
  assert.deepEqual(await next.due(), []);
  assert.deepEqual((await next.load("job")).plan, plan);
  assert.equal(await next.reserve("other", mint), true);
  await next.cancelReservation("other");
  await next.tick("b", "b2", false, token.generation);
  assert.ok(await next.tick("a", "a2", true, null));
});

test("partial Split, lost send response and expired intent survive a takeover", async (t) => {
  const { db, restart } = await fixture(t);
  const s = rehearsalStore(db);
  const lease = await s.tick("a", "1", true, null);
  const pair = { offered: false, message: "thin" };
  await s.pairs(lease).save("1", pair);
  const inputs = {
    quoteLamports: 9007199254740993n,
    priceHistory: [[1, 2]],
    coinFacts: { isMayhem: false, currentBuyPath: true },
  };
  await s.saveInputs(lease, "1", inputs);
  const store = s.topUps(lease);
  const empty = { market: "m", why: "tie", slot: null, yesMint: null, holders: [] };
  await store.save(empty);
  const snap = await store.capture({
    ...empty,
    slot: 33,
    yesMint: "yes",
    batchSize: 1,
    holders: ["alice", "bob"].map((owner) => ({ owner, shares: 9007199254740994n, paid: 4503599627370497n, done: false })),
  });
  const action = { market: "m", action: "payout", batch: 0 };
  let sends = 0;
  async function send(adapter, token) {
    await adapter.stage(token, action, "sig", 100n);
    sends++;
    throw new Error("response lost");
  }
  await assert.rejects(send(s, lease), /response lost/);
  await s.tick("a", "1", false, lease.generation);
  const next = rehearsalStore(await restart());
  const token = await next.tick("b", "2", true, null);
  assert.deepEqual(await next.pairs(token).load("1"), pair);
  assert.deepEqual(await next.inputs("1"), inputs);
  await assert.rejects(send(next, token), /conflicting/);
  assert.equal(sends, 1);
  const intent = await next.intent(action);
  assert.equal(intent.finalized, false);
  assert.ok(BigInt(intent.lastValidBlockHeight) < 101n);
  await assert.rejects(next.stage(token, action, "replacement", 150n));
  await assert.rejects(next.confirm(token, action, "wrong"));

  const recovered = next.topUps(token);
  const updated = structuredClone(snap);
  Object.assign(updated.holders[0], { done: true, signature: "sig" });
  await assert.rejects(recovered.save(updated), /receipt/);
  await next.confirm(token, action, "sig");
  assert.equal((await next.intent(action)).finalized, true);
  await recovered.save(updated);
  await assert.rejects(recovered.save(snap));
  await assert.rejects(recovered.save({ ...updated, slot: 34 }));
  assert.deepEqual(await recovered.capture({ ...snap, slot: 44 }), updated);
  assert.deepEqual(await recovered.load("m"), updated);
});

test("atomic sponsor limits, replay and restart", async (t) => {
  const { db, restart } = await fixture(t);
  const limits = { perWalletTxs: 2, perWalletAtas: 1, demoTxs: 3, demoLamports: 10n, windowSecs: 60 };
  const b = d1Budget(db, limits);
  const msg = (i) => String(i).padStart(64, "0");
  const results = await Promise.all([1, 1].map((i) => b.reserve("alice", 3n, 1, msg(i))));
  assert.equal(results.filter((r) => r.ok).length, 1);
  results.find((r) => r.ok).release();
  const fresh = await restart();
  const gateway = d1Budget(fresh, limits);
  assert.equal((await gateway.reserve("alice", 1n, 0, msg(1))).ok, false);
  assert.equal((await gateway.reserve("alice", 1n, 1, msg(2))).ok, false);
  assert.equal((await gateway.reserve("alice", 1n, 0, msg(2))).ok, true);
  assert.equal((await gateway.reserve("alice", 1n, 0, msg(3))).ok, false);
  assert.equal((await gateway.reserve("bob", 7n, 0, msg(4))).ok, false);
  assert.equal((await gateway.reserve("bob", 5n, 0, msg(4))).ok, true);
  assert.equal((await gateway.reserve("bob", 1n, 0, msg(5))).ok, false);
  await fresh.prepare("UPDATE sponsored SET at=unixepoch()-61").run();
  assert.equal((await gateway.reserve("bob", 1n, 0, msg(5))).ok, true);
  assert.equal((await gateway.reserve("alice", 1n, 0, msg(1))).ok, false);
});

test("replay host starts against both D1 pins using the Crank Sampler", async (t) => {
  const { db, restart } = await fixture(t);
  const store = rehearsalStore(db);
  const plan = await coldPlan();
  await store.reserve("cold", plan.job.mint);
  await store.publish("cold", plan, 1);
  const restored = rehearsalStore(await restart());
  const {
    plan: { lookbacks },
  } = await restored.load("cold");
  assert.equal(lookbacks[1].pinnedAt - lookbacks[0].pinnedAt, 930);
  for (const key of lookbacks) {
    // 25.821 seconds until cron plus each measured host overhead, then a worst-phase tick.
    for (const delay of [25821 + 12615, 25821 + 12606, 60000 + 12615, 100000]) {
      const { result, unique } = await coldSample(key, delay);
      assert.equal(result.slotsSent, delay === 100000 ? 50 : 75);
      assert.equal(result.slotsLost, 0);
      assert.equal(result.reading.pinnedAt, key.pinnedAt);
      assert.equal(unique, result.slotsSent + 1);
    }
    // Five minutes for the first trigger is too late. No history means no Reading.
    const missed = await coldSample(key, 300000);
    assert.equal(missed.result, null);
    assert.deepEqual(missed.history, [key.pinnedAt]);
    assert.equal(missed.unique, 0);
  }
});

test("Worker dispatches once per host, then a new leader reconciles a lost response", async (t) => {
  const { build } = createRequire(import.meta.url)("esbuild");
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../../packages/crank-service/src/window-worker.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  });
  const limits = { demoTxs: 1, perWalletTxs: 1, perWalletAtas: 2, demoLamports: "100", windowSecs: 3600 };
  const bindings = { GATEWAY_TOKEN: randomBytes(32).toString("hex"), SPONSOR_LIMITS: JSON.stringify(limits) };
  const both = Promise.withResolvers();
  let origin;
  const calls = [];
  let sends = 0;
  let lost = false;
  let recovered = false;
  let first;
  const sig = "A".repeat(88);
  const tx = async () => ({
    signature: sig,
    height: 100n,
    broadcast: async () => {
      sends++;
      throw new Error("lost response");
    },
  });
  const chain = {
    status: async () => (lost ? { confirmationStatus: "finalized", err: null, slot: 123n } : null),
    height: async () => 99n,
    matches: async (s, slot) => s === sig && slot === 123n,
  };
  for (const host of ["a", "b"]) {
    const key = "HOST_" + host.toUpperCase();
    const token = (bindings[key + "_TOKEN"] = randomBytes(32).toString("hex"));
    const server = windowHost({
      host,
      token,
      get origin() {
        return origin;
      },
      cluster: async () => "devnet",
      async run(w) {
        calls.push(host);
        assert.equal(w.request, "scheduled");
        const leader = await w.tick(true);
        if (!leader) {
          both.resolve();
          return;
        }
        if (!lost) {
          first = host;
          await both.promise;
          assert.equal((await w.progress()).ready, true);
          await settleTie(w, (journal) => reconcile(journal, chain, tx));
          lost = true;
        } else {
          assert.notEqual(host, first);
          await recoverSplit(w, async (window, proof, ixs) => {
            assert.equal(proof.action, "payout");
            assert.equal(proof.holders[0].paid, 21n);
            assert.equal(ixs, undefined);
            return reconcile(window.journal("payout"), chain, tx);
          });
          recovered = true;
        }
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    bindings[key + "_URL"] = "http://127.0.0.1:" + server.address().port;
  }
  const { db, worker, url } = await fixture(t, { script: outputFiles[0].text, bindings });
  origin = url.origin;
  const s = rehearsalStore(db);
  const plan = await coldPlan(Math.floor(Date.now() / 1000));
  await s.reserve("scheduled", plan.job.mint);
  await s.publish("scheduled", plan, 1);
  const tick = async () => assert.equal((await worker.scheduled()).outcome, "ok");
  await tick();
  assert.deepEqual([...calls].sort(), ["a", "b"]);
  assert.equal(sends, 1);
  await tick();
  assert.equal(calls.length, 2);
  const row = await db.prepare("SELECT session,boot,seq FROM crank_session WHERE host='a'").first();
  const send = async (path, token, data) =>
    fetch(path, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
  assert.equal((await send(bindings.HOST_A_URL + "/dispatch", bindings.HOST_B_TOKEN, { session: row.session })).status, 401);
  assert.equal((await send(bindings.HOST_A_URL + "/dispatch", bindings.HOST_A_TOKEN, { session: row.session })).status, 409);
  assert.equal(
    (await send(bindings.HOST_A_URL + "/dispatch", bindings.HOST_A_TOKEN, { session: row.session, transaction: "unexpected" }))
      .status,
    400,
  );
  assert.equal(
    (await send(origin + "/a", bindings.HOST_A_TOKEN, { ...row, seq: 1, op: "tick", generation: null, well: true })).status,
    409,
  );
  await db.prepare("UPDATE crank_session SET expires=0").run();
  assert.equal(
    (await send(origin + "/a", bindings.HOST_A_TOKEN, { ...row, op: "tick", generation: null, well: true })).status,
    409,
  );
  // Simulate the original host unavailable for the next window and force the old lease stale.
  await db.prepare("UPDATE leadership SET beat=unixepoch()-16").run();
  await db.prepare("UPDATE crank_session SET window=-1 WHERE host<>?").bind(first).run();
  await tick();
  assert.equal(recovered, true);
  assert.equal(sends, 1);
  assert.equal((await s.intent({ market: plan.lookbacks[0].market, action: "payout", batch: 0 })).finalized, true);
  assert.equal(calls.length, 3);
  assert.deepEqual(await s.due(), []);
  await tick();
  assert.equal(calls.length, 3);
  const last = await db.prepare("SELECT session,boot,seq FROM crank_session WHERE host<>? AND expires>unixepoch()").bind(first).first();
  const standby = first === "a" ? "b" : "a";
  const done = await send(origin + "/" + standby, bindings["HOST_" + standby.toUpperCase() + "_TOKEN"], {
    ...last,
    op: "tick",
    generation: null,
    well: true,
  });
  assert.deepEqual(await done.json(), { generation: null, finished: true });
  const config = { REHEARSAL_ORIGIN: origin, GATEWAY_TOKEN: bindings.GATEWAY_TOKEN };
  const gateway = remoteState(config, limits);
  assert.deepEqual(JSON.parse(await gateway.jobs()), [plan]);
  const reserve = (client) => client.reserve(plan.job.mint, 99n, 1, "c".repeat(64));
  await assert.rejects(reserve(remoteState({ ...config, GATEWAY_TOKEN: bindings.HOST_A_TOKEN }, limits)));
  await assert.rejects(reserve(remoteState(config, { ...limits, demoTxs: 2 })));
  const granted = await reserve(gateway);
  assert.equal(granted.ok, true);
  granted.release();
  assert.equal((await reserve(remoteState(config, limits))).ok, false);
  assert.equal((await gateway.reserve(plan.job.mint, 1n, 0, "d".repeat(64))).ok, false);
});

test("reconciliation fails closed on ambiguity, failed status, mismatched state and expiry", async () => {
  const journal = {
    intent: async () => ({ signature: "saved", lastValidBlockHeight: "5", finalized: false }),
    stage: assert.fail,
    confirm: assert.fail,
  };
  const chain = { status: async () => null, height: async () => 6n, matches: async () => false };
  await assert.rejects(reconcile(journal, chain, assert.fail), /Expired/);
  chain.status = async () => ({ confirmationStatus: "finalized", err: true, slot: 1n });
  await assert.rejects(reconcile(journal, chain, assert.fail), /failed/);
  chain.status = async () => ({ confirmationStatus: "finalized", err: null, slot: 1n });
  await assert.rejects(reconcile(journal, chain, assert.fail), /mismatch/);
});

test("legacy claims survive a restart without redispatch or copying pending wires", async (t) => {
  const { db, restart } = await fixture(t);
  const root = await mkdtemp(join(tmpdir(), "claims-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plan = await coldPlan();
  const market = plan.lookbacks[0].market;
  await writeFile(join(root, "jobs.json"), JSON.stringify([plan]));
  await mkdir(join(root, "topups", "pending"), { recursive: true });
  const file = join(root, "topups", market + ".json");
  const snap = {
    market,
    slot: 44,
    holders: [{ owner: plan.job.mint, shares: "18014398509481986n", paid: "9007199254740993n", done: false }],
  };
  await writeFile(file, JSON.stringify(snap));
  await assert.rejects(archive(db, root), /Unverified payment/);
  Object.assign(snap.holders[0], { done: true, signature: "A".repeat(88) });
  await writeFile(file, JSON.stringify(snap));
  const pending = join(root, "topups", "pending", market + "-0.json");
  await writeFile(pending, "redacted");
  await assert.rejects(archive(db, root), /Reconcile signed/);
  await rm(pending);
  assert.deepEqual(await archive(db, root), { jobs: 1, markets: 1, records: 1 });
  const store = rehearsalStore(await restart());
  assert.deepEqual(await store.due(), []);
  assert.deepEqual((await store.load("archive-0")).plan, plan);
  const split = await store.topUps(await store.tick("a", "boot", true, null)).load(market);
  assert.equal(split.holders[0].paid, 9007199254740993n);
  assert.equal(split.holders[0].signature, "A".repeat(88));
});

test("offline volume copy", { skip: !process.env.REHEARSAL_STATE_COPY }, async (t) => {
  const { db } = await fixture(t);
  t.diagnostic(JSON.stringify(await archive(db, process.env.REHEARSAL_STATE_COPY)));
});
