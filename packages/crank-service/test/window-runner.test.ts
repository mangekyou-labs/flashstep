import { describe, it, expect, vi } from "vitest";
import { boundedRunner } from "../src/window-runner.ts";
import type { Window } from "../src/window-host.ts";
import { planJob } from "../src/streamer-jobs.ts";
import { MINT } from "./helpers.ts";

describe("overlapping Crank requests", () => {
  it("keeps one sampler through both pins, only advances while leading and stops at the last disconnect", async () => {
    const now = 2_000_000_000;
    const plan = await planJob({
      now,
      choice: "updown-15",
      stream: { mint: MINT, id: "stream", coin: "$TEST" },
      ids: { next: () => 123n },
    });
    vi.useFakeTimers();
    vi.setSystemTime(now * 1000);
    try {
      const samples: number[] = [];
      let advances = 0;
      const stopped: number[] = [];
      const run = boundedRunner({
        sampler: {
          async runLookback(key, signal) {
            samples.push(key.pinnedAt);
            return new Promise((_, reject) =>
              signal!.addEventListener("abort", () => {
                stopped.push(key.pinnedAt);
                reject();
              }),
            );
          },
        },
        well: async () => true,
        advance: async () => {
          advances++;
          return false;
        },
        alert: () => {
          throw new Error("unexpected alert");
        },
      });
      const open = (leader: boolean) => {
        const stop = new AbortController();
        const w: Window = {
          splits: { load: async () => null, save: async () => {} },
          finish: async () => {},
          progress: async () => ({ ready: true, create: null, seed: null, settle: null }),
          request: "job",
          plan,
          signal: stop.signal,
          tick: async () => leader,
          journal: () => {
            throw new Error("unused");
          },
        };
        return { stop, done: run(w) };
      };
      let active = open(false);
      await vi.advanceTimersByTimeAsync(240000);
      expect(advances).toBe(0);
      for (let i = 0; i < 4; i++) {
        const next = open(true);
        active.stop.abort();
        await active.done;
        active = next;
        await vi.advanceTimersByTimeAsync(240000);
      }
      expect(samples).toEqual([now + 120, now + 1050]);
      expect(stopped).toEqual([]);
      expect(advances).toBeGreaterThan(300);
      active.stop.abort();
      await active.done;
      expect(stopped).toEqual(samples);
      const count = advances;
      await vi.advanceTimersByTimeAsync(9000);
      expect(advances).toBe(count);
    } finally {
      vi.useRealTimers();
    }
  });
});
