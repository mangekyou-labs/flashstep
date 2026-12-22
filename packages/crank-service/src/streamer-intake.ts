/** How a Crank host takes on the Streamer service's jobs: ordinary ones at once, synthetic ones only after its own Devnet check. */
import { MIN_MARKET_SECS } from "@flashstep/predict-client";
import type { ClusterVerdict } from "./devnet.ts";
import type { PlannedJob, UpDownJob } from "./streamer-jobs.ts";

type Decision = "accept" | "refuse";

/** The last moment Predict would still create this market. */
const openableUntil = (j: UpDownJob) => j.startPinnedAt + j.windowMin * 60 - MIN_MARKET_SECS;

/** Returns the pass to run each tick. `accept` gets each job once: the host then samples and, unless it is a fork job, keeps it. */
export function streamerIntake(c: {
  jobs(): Promise<PlannedJob[]>;
  /** Asks every RPC this host would use for a synthetic job. */
  cluster(): Promise<ClusterVerdict>;
  marketExists(marketId: string): Promise<boolean>;
  now(): number;
  accept(p: PlannedJob): void;
  log(e: Record<string, unknown>): void;
}): () => Promise<void> {
  const seen = new Set<string>();
  const checking = new Set<string>();
  const waiting = new Set<string>();
  const decided = new Map<string, Decision>();

  /** Null = could not tell: the next pass asks again. */
  async function decide(job: UpDownJob, cluster: Promise<ClusterVerdict>): Promise<Decision | null> {
    const verdict = await cluster;
    if (verdict === "unreadable") {
      if (!waiting.has(job.marketId)) c.log({ synthetic: "waiting", market: job.marketId, why: "an RPC of this host did not answer the Devnet check" });
      waiting.add(job.marketId);
      return null;
    }
    let why = verdict === "wrong" ? "an RPC of this host is not on Devnet" : null;
    // After a restart a market may already be open and still needs its result. One that never opened no longer can.
    if (!why && c.now() > openableUntil(job) && !(await c.marketExists(job.marketId))) why = "too late to open";
    if (why) c.log({ synthetic: "refused", market: job.marketId, why });
    return why ? "refuse" : "accept";
  }

  return async () => {
    let cluster: Promise<ClusterVerdict> | undefined;
    for (const p of await c.jobs()) {
      const key = p.lookbacks.map(l => `${l.market}:${l.pinnedAt}`).join("|");
      if (seen.has(key)) continue;
      if (p.synthetic) {
        const decision = decided.get(key);
        if (!decision) {
          // In the background, so a slow RPC never delays this pass. A later pass acts on the answer.
          if (checking.has(key)) continue;
          checking.add(key);
          cluster ??= c.cluster();
          void decide(p.job as UpDownJob, cluster)
            .then(d => void (d && decided.set(key, d)), () => {})
            .finally(() => checking.delete(key));
          continue;
        }
        seen.add(key);
        if (decision === "accept") c.accept(p);
        continue;
      }
      seen.add(key);
      c.accept(p);
    }
  };
}
