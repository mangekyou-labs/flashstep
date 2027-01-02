/**
 * Current Stream markets, from the Streamer service's shared jobs file (the same JSON file the Crank hosts read, see
 * crank-service `jobs-file.ts`) confirmed on chain. The jobs file says which Predict market ids belong to a Stream;
 * the chain says who made the market, in what collateral, and whether it is resolved.
 * A listed market stays known for good. Predict has no deadline for a claim or a pair redemption, so the gateway has none
 * either: the budgets bound the cost, and the market's own end stops buys and sells (`vet.ts`).
 * A Predict market id is first come first served, so the authority must be one the operator names, never just any.
 */
import { type Address, address } from "@solana/kit";
import { decodeMarket, isMarketAccount, marketPda, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { readFile } from "node:fs/promises";
import { record } from "./json.ts";
import type { StreamMarket } from "./vet.ts";

export type ChainPort = { getAccount(a: Address): Promise<{ owner: Address; data: Uint8Array } | null> };

const idOf = (v: unknown) => (typeof v === "string" && /^(0|[1-9]\d{0,19})$/.test(v) && BigInt(v) <= 0xffff_ffff_ffff_ffffn ? BigInt(v) : null);

/** Predict market ids of the jobs the keeper created (`fork` jobs belong to the fork program). */
function listed(contents: string): bigint[] {
  const jobs: unknown = JSON.parse(contents);
  if (!Array.isArray(jobs)) throw new Error("the jobs file is not a list");
  return jobs.flatMap(j => {
    if (!record(j) || !record(j.job) || j.fork !== undefined) return [];
    const ids = j.job.kind === "pair" ? [idOf(j.job.lowId), idOf(j.job.highId)] : j.job.kind === "updown" ? [idOf(j.job.marketId)] : [];
    return ids.filter(id => id !== null);
  });
}

export function streamMarketCatalog(c: {
  jobsFile: string;
  jobs?(): Promise<string>;
  chain: ChainPort;
  collateralMint: Address;
  authorities: readonly Address[];
  cacheMs?: number;
}): (market: Address) => Promise<StreamMarket | null> {
  let cached: { at: number; byMarket: Map<Address, bigint> } | null = null;

  async function loadJobsIndex() {
    if (cached && Date.now() - cached.at < (c.cacheMs ?? 2_000)) return cached.byMarket;
    const byMarket = new Map<Address, bigint>();
    try {
      for (const id of listed(c.jobs ? await c.jobs() : await readFile(c.jobsFile, "utf8"))) byMarket.set(await marketPda(id), id);
    } catch (error) {
      if (c.jobs || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    cached = { at: Date.now(), byMarket };
    return byMarket;
  }

  return async market => {
    const id = (await loadJobsIndex()).get(address(market));
    if (id === undefined) return null;
    const account = await c.chain.getAccount(market);
    if (!account || account.owner !== PREDICT_PROGRAM || !isMarketAccount(account.data)) return null;
    const m = decodeMarket(account.data);
    if (m.marketId !== id || m.collateralMint !== c.collateralMint || !c.authorities.includes(m.authority)) return null;
    return { market, authority: m.authority, collateralMint: m.collateralMint, resolved: m.resolved, endTs: m.endTs };
  };
}
