import { FAUCET_DEMO_MINT, marketPda, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { address, generateKeyPairSigner, type Instruction } from "@solana/kit";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ClusterVerdict } from "../src/devnet.ts";
import { appendJob, readJobs } from "../src/jobs-file.ts";
import { advanceMarket, upDownMarketJob } from "../src/keeper-jobs.ts";
import { MarketKeeper } from "../src/keeper.ts";
import { streamerIntake } from "../src/streamer-intake.ts";
import { keeperJob, planJob, type PlannedJob, type UpDownJob } from "../src/streamer-jobs.ts";
import { syntheticOpener } from "../src/synthetic.ts";
import { MINT } from "./helpers.ts";

const NOW = 1_800_000_000;
const settle = () => new Promise(r => setTimeout(r, 5));

const ordinary = await planJob({ now: NOW, choice: "updown-5", stream: { id: "stream-1", mint: MINT, coin: "$X" }, ids: { next: () => 1n } });
const synthetic: PlannedJob = { ...(await planJob({ now: NOW, choice: "updown-15", stream: { id: `synthetic-${MINT}`, mint: MINT, coin: "$X" }, ids: { next: () => 2n } })), synthetic: true };

function host(cluster: () => Promise<ClusterVerdict>, over: { now?: number; exists?: () => Promise<boolean> } = {}) {
  const accepted: PlannedJob[] = [];
  const logs: Record<string, unknown>[] = [];
  let now = over.now ?? NOW;
  let checks = 0;
  const poll = streamerIntake({
    jobs: async () => [synthetic, ordinary],
    cluster: () => (checks++, cluster()),
    marketExists: over.exists ?? (async () => false),
    now: () => now,
    accept: p => void accepted.push(p),
    log: e => void logs.push(e),
  });
  return { poll, accepted, logs, checks: () => checks, setNow: (n: number) => (now = n) };
}

describe("a Crank host taking on the Streamer service's jobs", () => {
  it("acts on a synthetic job once every RPC is shown to be Devnet, and only once", async () => {
    const h = host(async () => "devnet");
    for (let i = 0; i < 4; i++) await h.poll(), await settle();
    expect(h.accepted).toEqual([ordinary, synthetic]);
    expect(h.checks()).toBe(1);
  });

  it("refuses a wrong cluster for good, without touching ordinary jobs", async () => {
    const verdicts: ClusterVerdict[] = ["wrong", "devnet"];
    const h = host(async () => verdicts.shift()!);
    for (let i = 0; i < 4; i++) await h.poll(), await settle();
    expect(h.accepted).toEqual([ordinary]);
    expect(h.checks()).toBe(1);
    expect(h.logs).toEqual([expect.objectContaining({ synthetic: "refused", market: "2" })]);
  });

  it("retries a failed read on the next pass", async () => {
    const verdicts: ClusterVerdict[] = ["unreadable", "unreadable", "devnet"];
    const h = host(async () => verdicts.shift()!);
    for (let i = 0; i < 2; i++) await h.poll(), await settle();
    expect(h.accepted).toEqual([ordinary]);
    expect(h.logs).toEqual([expect.objectContaining({ synthetic: "waiting", market: "2" })]);
    for (let i = 0; i < 2; i++) await h.poll(), await settle();
    expect(h.accepted).toEqual([ordinary, synthetic]);
  });

  it("does not hold up ordinary jobs while a check hangs, nor start a second one", async () => {
    const h = host(() => new Promise(() => {}));
    await h.poll();
    await h.poll();
    expect(h.accepted).toEqual([ordinary]);
    expect(h.checks()).toBe(1);
  });

  it("drops a job whose opening is no longer possible, but finishes one that is already open", async () => {
    const late = NOW + 120 + 900 - 300 + 1; // Predict needs 300 s before the Cutoff
    const never = host(async () => "devnet", { now: late });
    const open = host(async () => "devnet", { now: late, exists: async () => true });
    for (const h of [never, open]) for (let i = 0; i < 3; i++) await h.poll(), await settle();
    expect(never.accepted).toEqual([ordinary]);
    expect(open.accepted).toEqual([ordinary, synthetic]);
  });

  it("retries when it cannot tell whether a late market is open", async () => {
    let reads = 0;
    const h = host(async () => "devnet", { now: NOW + 5000, exists: async () => { if (reads++ === 0) throw new Error("rpc"); return true; } });
    for (let i = 0; i < 3; i++) await h.poll(), await settle();
    expect(h.accepted).toEqual([ordinary, synthetic]);
  });
});

describe("a synthetic job from the operator's request to Predict", () => {
  it("is created by the real keeper from the shared jobs file", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "synthetic-")), "jobs.json");
    const open = syntheticOpener({ cluster: async () => "devnet", now: () => NOW, ids: { next: () => 77n }, jobs: () => readJobs(path), append: j => appendJob(path, j) });
    expect(await open({ mint: MINT, coin: "$BONK", window: 5 })).toMatchObject({ opened: true, marketId: "77" });

    const accepted: PlannedJob[] = [];
    const poll = streamerIntake({ jobs: () => readJobs(path), cluster: async () => "devnet", marketExists: async () => false, now: () => NOW, accept: p => void accepted.push(p), log: () => {} });
    await poll();
    await settle();
    await poll();

    const sent: Instruction[][] = [];
    const keeper = new MarketKeeper({
      resolver: await generateKeyPairSigner(), readingsProgram: address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh"), collateralMint: FAUCET_DEMO_MINT,
      chain: { getAccountData: async () => null, getClockUnix: async () => NOW + 5 }, send: async ixs => void sent.push(ixs), log: () => {},
    });
    await advanceMarket(keeper, "leader", upDownMarketJob(keeperJob(accepted[0]) as UpDownJob));
    const init = sent[0].at(-1)!;
    expect(init.programAddress).toBe(PREDICT_PROGRAM);
    expect(init.accounts![1].address).toBe(await marketPda(77n));
    expect(new TextDecoder().decode(new Uint8Array(init.data!))).toContain("Rehearsal: $BONK Up in 5 min");
  });
});
