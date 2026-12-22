import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Address, generateKeyPairSigner, getAddressEncoder } from "@solana/kit";
import { marketPda, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEMO_MINT } from "./helpers.ts";
import { appendJob, readJobs } from "../../crank-service/src/jobs-file.ts";
import { syntheticOpener } from "../../crank-service/src/synthetic.ts";
import { type ChainPort, streamMarketCatalog } from "../src/catalog.ts";

const enc = getAddressEncoder();

/** Predict's Market account, the fields the gateway reads (offsets from predict-client's decodeMarket). */
function marketAccount(a: { authority: Address; marketId: bigint; collateralMint: Address; endTs: number; resolved?: boolean }) {
  const d = new Uint8Array(400);
  d.set([219, 190, 213, 55, 0, 227, 198, 154]);
  d.set(enc.encode(a.authority), 8);
  const v = new DataView(d.buffer);
  v.setBigUint64(40, a.marketId, true);
  d.set(enc.encode(a.collateralMint), 48);
  v.setBigInt64(184, BigInt(a.endTs), true);
  d[312] = a.resolved ? 1 : 0;
  return d;
}

const job = (over: object, endPinnedAt: number, fork?: true) => ({
  job: { kind: "updown", streamId: "s", coin: "BONK", mint: "m", marketId: "7", startPinnedAt: 1, windowMin: 5, ...over },
  endPinnedAt, lookbacks: [{ market: "x", mint: "m", pinnedAt: 1 }], ...(fork ? { fork } : {}),
});

describe("current Stream markets", () => {
  let dir: string;
  beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "catalog-"))));
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function setup(jobs: unknown[], over: { authority?: Address; owner?: Address; collateralMint?: Address; id?: bigint } = {}) {
    const authority = (await generateKeyPairSigner()).address;
    const market = await marketPda(7n);
    const file = join(dir, "jobs.json");
    await writeFile(file, JSON.stringify(jobs));
    const chain: ChainPort = {
      async getAccount(a) {
        return a === market ? { owner: over.owner ?? PREDICT_PROGRAM, data: marketAccount({ authority: over.authority ?? authority, marketId: over.id ?? 7n, collateralMint: over.collateralMint ?? DEMO_MINT, endTs: 1_000 }) } : null;
      },
    };
    const catalogOf = (jobsFile: string) => streamMarketCatalog({ jobsFile, chain, collateralMint: DEMO_MINT, authorities: [authority], now: () => 1_100, claimGraceSecs: 3_600 });
    return { find: catalogOf(file), catalogOf, market, authority };
  }

  it("knows a market the shared jobs file lists, with the authority read from the chain", async () => {
    const s = await setup([job({}, 1_030)]);
    expect(await s.find(s.market)).toEqual({ market: s.market, authority: s.authority, collateralMint: DEMO_MINT, resolved: false, endTs: 1_000 });
  });

  it("knows a synthetic Streamer's market, from the job the Streamer service writes", async () => {
    const s = await setup([]);
    const jobsFile = join(dir, "synthetic.json");
    const open = syntheticOpener({ cluster: async () => "devnet", now: () => 1_000, ids: { next: () => 7n }, jobs: () => readJobs(jobsFile), append: j => appendJob(jobsFile, j) });
    expect(await open({ mint: DEMO_MINT, coin: "$BONK", window: 5 })).toMatchObject({ opened: true, marketId: "7" });
    expect(await s.catalogOf(jobsFile)(s.market)).toEqual({ market: s.market, authority: s.authority, collateralMint: DEMO_MINT, resolved: false, endTs: 1_000 });
  });

  it("knows both sides of a pair", async () => {
    const s = await setup([job({ kind: "pair", lowId: "7", highId: "8", marketId: undefined }, 1_030)]);
    expect(await s.find(s.market)).not.toBeNull();
  });

  it("does not know a market no job lists", async () => {
    const s = await setup([job({ marketId: "9" }, 1_030)]);
    expect(await s.find(s.market)).toBeNull();
  });

  it("does not know a market after its claim grace has passed", async () => {
    const s = await setup([job({}, 1_100 - 3_601)]);
    expect(await s.find(s.market)).toBeNull();
  });

  it("leaves fork jobs alone: those markets are not Predict's", async () => {
    const s = await setup([job({}, 1_030, true)]);
    expect(await s.find(s.market)).toBeNull();
  });

  it("does not know a market whose account is not Predict's, in another collateral, or made by an unexpected authority", async () => {
    const stranger = (await generateKeyPairSigner()).address;
    for (const over of [{ owner: stranger }, { collateralMint: stranger }, { authority: stranger }, { id: 8n }]) {
      const s = await setup([job({}, 1_030)], over);
      expect(await s.find(s.market)).toBeNull();
    }
  });

  it("knows nothing when the jobs file is missing", async () => {
    const s = await setup([job({}, 1_030)]);
    const find = streamMarketCatalog({ jobsFile: join(dir, "none.json"), chain: { getAccount: async () => null }, collateralMint: DEMO_MINT, authorities: [s.authority], now: () => 1, claimGraceSecs: 1 });
    expect(await find(s.market)).toBeNull();
  });
});
