import { address } from "@solana/kit";
import type { Window } from "./window-host.ts";
import { lookbackRetryMs, type Sampler } from "./sampler.ts";

type Config = {
  sampler: Pick<Sampler, "runLookback">;
  well(): Promise<boolean>;
  // Reconcile pending actions before starting new keeper work. Return true only after final settlement and all Split batches.
  advance(window: Window): Promise<boolean>;
  alert(request: string, step: "sampling" | "keeper" | "coordination"): void;
};

// Overlapping HTTP requests extend a single job. Dropping the last request cancels the sampler.
export function boundedRunner(c: Config) {
  const jobs = new Map<string, { sessions: Set<Window>; stop: AbortController; done: Promise<void> }>();
  async function loop(sessions: Set<Window>, signal: AbortSignal) {
    const samples = new Map<number, { attempts: number; retryAt: number }>();
    let advancing = false,
      complete = false;
    while (!signal.aborted && !complete) {
      const current = Array.from(sessions).at(-1);
      if (!current) return;
      const { request, plan } = current;
      for (const key of plan.lookbacks) {
        const prev = samples.get(key.pinnedAt);
        if (Date.now() / 1000 < key.pinnedAt - 120 || (prev && Date.now() < prev.retryAt)) continue;
        const state = { attempts: (prev?.attempts ?? 0) + 1, retryAt: Infinity };
        samples.set(key.pinnedAt, state);
        void c.sampler.runLookback({ ...key, market: address(key.market), mint: address(key.mint) }, signal).catch(() => {
          if (signal.aborted) return;
          state.retryAt = Date.now() + lookbackRetryMs(state.attempts, Math.floor(Date.now() / 1000), key.pinnedAt);
          c.alert(request, "sampling");
        });
      }
      try {
        const well = await c.well();
        const lead = await current.tick(well);
        if (!signal.aborted && !current.signal.aborted && well && lead && !advancing) {
          advancing = true;
          void c
            .advance(current)
            .then((done) => {
              complete = done;
            })
            .catch(() => c.alert(request, "keeper"))
            .finally(() => {
              advancing = false;
            });
        }
      } catch {
        if (!signal.aborted) c.alert(request, "coordination");
      }
      if (signal.aborted || complete) break;
      await new Promise<void>((resolve) => {
        const end = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", end);
          resolve();
        };
        const timer = setTimeout(end, 3000);
        signal.addEventListener("abort", end, { once: true });
      });
    }
  }
  return async (w: Window) => {
    if (w.signal.aborted) return;
    let job = jobs.get(w.request);
    if (!job) {
      const sessions = new Set([w]);
      const stop = new AbortController();
      job = { sessions, stop, done: loop(sessions, stop.signal) };
      jobs.set(w.request, job);
    }
    job.sessions.add(w);
    const end = new Promise<void>((resolve) => w.signal.addEventListener("abort", () => resolve(), { once: true }));
    try {
      await Promise.race([job.done, end]);
    } finally {
      job.sessions.delete(w);
      if (!job.sessions.size) {
        job.stop.abort();
        jobs.delete(w.request);
      }
    }
  };
}
