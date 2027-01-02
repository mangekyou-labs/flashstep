import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { forkPdas, FORK_PROGRAM, LOOKBACK_SECS, marketPda, PREDICT_PROGRAM } from "@flashstep/predict-client";
import type { TopUpStore } from "./keeper.ts";
import type { PairStore, PlannedJob } from "./streamer-jobs.ts";

type CatalogDeps = { jobs: () => Promise<PlannedJob[]>; isSplit: (account: string) => Promise<boolean>; pairStore?: Pick<PairStore, "load">; topUps?: Pick<TopUpStore, "load"> };

/** Who a job is shown as: the verified Stream's public details, or only the synthetic label. Null = not shown. */
const shownAs = (p: PlannedJob) => p.broadcast ?? (p.synthetic ? { synthetic: true as const } : null);

export function createBroadcastCatalog(deps: CatalogDeps) {
  const ids = (job: PlannedJob["job"]) => job.kind === "updown" ? [job.marketId] : [job.lowId, job.highId];

  async function market(planned: PlannedJob, id: string) {
    const { job, fork, endPinnedAt } = planned;
    const account = await (fork ? forkPdas.market : marketPda)(BigInt(id));
    const split = !fork && await deps.isSplit(account);
    const pair = !fork && job.kind === "pair" ? await deps.pairStore?.load(job.lowId) : null;
    if (pair?.offered === false) return null;
    const top = split ? await deps.topUps?.load(account) : null;
    return {
      id,
      account,
      program: fork ? FORK_PROGRAM : PREDICT_PROGRAM,
      coin: job.coin,
      mint: job.mint,
      readingMarket: planned.lookbacks[0]?.market,
      endPinnedAt,
      thresholdLamports: pair?.offered ? pair.sides.find(side => side.market === account)?.thresholdLamports : undefined,
      topUp: top && top.slot !== null ? { slot: top.slot, holders: top.holders.map(h => ({
        owner: h.owner, shares: String(h.shares), paid: String(h.paid), done: h.done,
      })) } : undefined,
      ...(job.kind === "updown" ? { windowMin: job.windowMin } : {}),
      opensAt: job.kind === "updown" ? job.startPinnedAt : job.openingPinnedAt,
      closesAt: endPinnedAt - LOOKBACK_SECS,
      ...(split ? { split: true as const } : {}),
    };
  }

  async function recent(planned: PlannedJob[]) {
    const recentJobs = [
      ...planned.filter(p => p.job.kind === "updown").slice(-8),
      ...planned.filter(p => p.job.kind === "pair").slice(-4),
    ];
    return (await Promise.all(recentJobs.flatMap(p => ids(p.job).map(id => market(p, id))))).filter(m => m !== null);
  }

  return {
    async listings(streamIds: string[]) {
      const jobs = await deps.jobs();
      return new Map(await Promise.all(streamIds.map(async id => [id, await recent(jobs.filter(p => p.job.streamId === id))] as const)));
    },
    /** The synthetic Streamers the jobs file knows, one entry per coin. Never verified: there is no Stream to verify. */
    async synthetics(now: number) {
      const all = (await deps.jobs()).filter(p => p.synthetic);
      return Promise.all([...new Set(all.map(p => p.job.streamId))].map(async id => {
        const jobs = all.filter(p => p.job.streamId === id);
        const { mint, coin } = jobs.at(-1)!.job;
        const openMarkets = jobs.flatMap(({ job, endPinnedAt }) =>
          job.kind === "updown" && endPinnedAt > now ? [{ choice: `updown-${job.windowMin}` as const, endPinnedAt }] : []);
        return { id, synthetic: true as const, verified: false as const, ended: false as const, mint, coin, openMarkets, markets: await recent(jobs) };
      }));
    },
    /** Every synthetic market's account, however old, so a browser never shows one as a Stream's just because the coin matches. */
    async syntheticMarkets(): Promise<string[]> {
      return Promise.all((await deps.jobs()).filter(p => p.synthetic).flatMap(p => ids(p.job).map(id => marketPda(BigInt(id)))));
    },
    async stream(streamId: string) {
      const jobs = (await deps.jobs()).filter(p => shownAs(p) && p.job.streamId === streamId);
      const latest = jobs.at(-1);
      const shown = latest && shownAs(latest);
      if (!shown) return null;
      // Keep the prior opening while the next one is pending, so its result stays visible.
      const recent = [
        ...jobs.filter(p => p.job.kind === "updown").slice(-2),
        ...jobs.filter(p => p.job.kind === "pair").slice(-2),
      ];
      const markets = (await Promise.all(recent.flatMap(p => ids(p.job).map(id => market(p, id))))).filter(m => m !== null);
      return { id: streamId, ...shown, markets };
    },
    async market(marketId: string) {
      const p = (await deps.jobs()).find(p => shownAs(p) && ids(p.job).includes(marketId));
      const shown = p && shownAs(p);
      if (!shown) return null;
      const entry = await market(p, marketId);
      return entry ? { id: p.job.streamId, ...shown, markets: [entry] } : null;
    },
  };
}

export type BroadcastCatalog = ReturnType<typeof createBroadcastCatalog>;

/** Predict reports a Split as NO. The keeper marks it before submitting the resolve; the overlay waits for the chain. */
export function splitMarkers(dir: string, topUpDir: string) {
  const exists = (path: string) => access(path).then(() => true, () => false);
  return {
    async record(account: string) {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, account), "");
    },
    async has(account: string) {
      return await exists(join(dir, account)) || await exists(join(topUpDir, `${account}.json`));
    },
  };
}
