import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { forkPdas, FORK_PROGRAM, LOOKBACK_SECS, marketPda, PREDICT_PROGRAM } from "@flashstep/predict-client";
import type { PlannedJob } from "./streamer-jobs.ts";

type CatalogDeps = { jobs: () => Promise<PlannedJob[]>; isSplit: (account: string) => Promise<boolean> };

export function createBroadcastCatalog(deps: CatalogDeps) {
  const ids = (job: PlannedJob["job"]) => job.kind === "updown" ? [job.marketId] : [job.lowId, job.highId];

  async function market(planned: PlannedJob, id: string) {
    const { job, fork, endPinnedAt } = planned;
    const account = await (fork ? forkPdas.market : marketPda)(BigInt(id));
    const split = !fork && await deps.isSplit(account);
    return {
      id,
      account,
      program: fork ? FORK_PROGRAM : PREDICT_PROGRAM,
      coin: job.coin,
      ...(job.kind === "updown" ? { windowMin: job.windowMin } : {}),
      opensAt: job.kind === "updown" ? job.startPinnedAt : job.openingPinnedAt,
      closesAt: endPinnedAt - LOOKBACK_SECS,
      ...(split ? { split: true as const } : {}),
    };
  }

  return {
    async stream(streamId: string) {
      const jobs = (await deps.jobs()).filter(p => p.broadcast && p.job.streamId === streamId);
      const latest = jobs.at(-1);
      if (!latest?.broadcast) return null;
      // Keep the prior opening while the next one is pending, so its result stays visible.
      const recent = [
        ...jobs.filter(p => p.job.kind === "updown").slice(-2),
        ...jobs.filter(p => p.job.kind === "pair").slice(-2),
      ];
      const markets = await Promise.all(recent.flatMap(p => ids(p.job).map(id => market(p, id))));
      return { id: streamId, ...latest.broadcast, markets };
    },
    async market(marketId: string) {
      const p = (await deps.jobs()).find(p => p.broadcast && ids(p.job).includes(marketId));
      if (!p?.broadcast) return null;
      return { id: p.job.streamId, ...p.broadcast, markets: [await market(p, marketId)] };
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
