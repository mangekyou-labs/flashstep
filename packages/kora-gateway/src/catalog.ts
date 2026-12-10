/**
 * Current Stream markets, from the Streamer service's shared jobs file (the same JSON file the Crank hosts read, see
 * crank-service `jobs-file.ts`) confirmed on chain. The jobs file says which Predict market ids belong to a Stream
 * and until when they matter; the chain says who made the market, in what collateral, and whether it is resolved.
 * A Predict market id is first come first served, so the authority must be one the operator names, never just any.
 */
import { type Address, address } from "@solana/kit";
import { decodeMarket, isMarketAccount, marketPda, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { readFile } from "node:fs/promises";
import { record } from "./json.ts";
import type { StreamMarket } from "./vet.ts";

export type ChainPort = { getAccount(a: Address): Promise<{ owner: Address; data: Uint8Array } | null> };

const idOf = (v: unknown) => (typeof v === "string" && /^(0|[1-9]\d{0,19})$/.test(v) && BigInt(v) <= 0xffff_ffff_ffff_ffffn ? BigInt(v) : null);

/** A Predict market id from the jobs file and the time its end was pinned. */
export type ListedMarket = { id: bigint; endPinnedAt: number };

/** Predict market ids of the jobs the keeper created (`fork` jobs belong to the fork program), with their end pin. */
function listed(contents: string): ListedMarket[] {
  const jobs: unknown = JSON.parse(contents);
  if (!Array.isArray(jobs)) throw new Error("the jobs file is not a list");
  return jobs.flatMap(j => {
    if (!record(j) || !record(j.job) || j.fork !== undefined || typeof j.endPinnedAt !== "number") return [];
    const ids = j.job.kind === "pair" ? [idOf(j.job.lowId), idOf(j.job.highId)] : j.job.kind === "updown" ? [idOf(j.job.marketId)] : [];
    return ids.flatMap(id => (id === null ? [] : [{ id, endPinnedAt: j.endPinnedAt as number }]));
  });
}

export function streamMarketCatalog(c: {
  jobsFile: string;
  chain: ChainPort;
  collateralMint: Address;
  authorities: readonly Address[];
  /** Unix seconds. */
  now?: () => number;
  /** How long after its end pin a market stays eligible, so Traders can still claim. */
  claimGraceSecs: number;
  cacheMs?: number;
}): (market: Address) => Promise<StreamMarket | null> {
  const now = c.now ?? (() => Date.now() / 1000);
  let cached: { at: number; byMarket: Map<Address, ListedMarket> } | null = null;

  async function loadJobsIndex() {
    if (cached && Date.now() - cached.at < (c.cacheMs ?? 2_000)) return cached.byMarket;
    const byMarket = new Map<Address, ListedMarket>();
    try {
      for (const e of listed(await readFile(c.jobsFile, "utf8"))) byMarket.set(await marketPda(e.id), e);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    cached = { at: Date.now(), byMarket };
    return byMarket;
  }

  return async market => {
    const entry = (await loadJobsIndex()).get(address(market));
    if (!entry || now() > entry.endPinnedAt + c.claimGraceSecs) return null;
    const account = await c.chain.getAccount(market);
    if (!account || account.owner !== PREDICT_PROGRAM || !isMarketAccount(account.data)) return null;
    const m = decodeMarket(account.data);
    if (m.marketId !== entry.id || m.collateralMint !== c.collateralMint || !c.authorities.includes(m.authority)) return null;
    return { market, authority: m.authority, collateralMint: m.collateralMint, resolved: m.resolved, endTs: m.endTs };
  };
}
