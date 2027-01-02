import { address, type Instruction } from "@solana/kit";
import { FAUCET_DEMO_MINT, marketPda, tokenAmount } from "@flashstep/predict-client";
import { MarketKeeper, TopUpShort, type KeeperConfig, type TopUpConfig } from "./keeper.ts";
import { upDownMarketJob } from "./keeper-jobs.ts";
import type { Window } from "./window-host.ts";
import type { devnetSender } from "./reconcile.ts";

class Pending extends Error {}

type Dependencies = Pick<KeeperConfig, "resolver" | "readingsProgram" | "chain" | "readingsChain" | "log"> &
  Pick<TopUpConfig, "yesHolders" | "getSlot"> & { submit: ReturnType<typeof devnetSender> };

// A new process always inspects the journal before consulting the current market.
// Confirmed account changes alone cannot authorize a subsequent payment.
export function windowKeeper(c: Dependencies) {
  return async (w: Window): Promise<boolean> => {
    const j = w.plan.job;
    if (!w.plan.synthetic || w.plan.fork || j.kind !== "updown" || j.windowMin !== 15) throw new Error("Unsupported plan");
    const job = upDownMarketJob(j);
    const market = await marketPda(job.marketId);
    if (!job.rehearsal || market !== address(w.plan.lookbacks[0].market)) throw new Error("Unexpected market");
    const progress = await w.progress();
    for (const action of ["create", "seed", "settle"] as const) {
      const previous = progress[action];
      if (!previous || previous.finalized) continue;
      if (action === "settle" && !previous.winner) throw new Error("Missing settlement proof");
      const proof = action === "settle" ? { action, winner: previous.winner! } : { action };
      if (!(await c.submit(w, proof))) return false;
    }
    const keeper = new MarketKeeper({
      resolver: c.resolver,
      readingsProgram: c.readingsProgram,
      chain: c.chain,
      readingsChain: c.readingsChain,
      log: c.log,
      collateralMint: FAUCET_DEMO_MINT,
      requireFinalizedReport: true,
      async send(ixs: Instruction[], proof) {
        if (!proof) throw new Error("Expected journal action");
        if (!(await c.submit(w, proof, ixs))) throw new Pending();
      },
      topUp: {
        yesHolders: c.yesHolders,
        getSlot: c.getSlot,
        store: w.splits,
        async payout(m, batch, ixs, funds) {
          const snap = await w.splits.load(m);
          if (!snap?.batchSize || m !== market) throw new Error("Missing payout schedule");
          const holders = snap.holders.filter((h) => h.paid > 0n).slice(batch * snap.batchSize, (batch + 1) * snap.batchSize);
          if (holders.some((h) => h.done) || holders.reduce((v, h) => v + h.paid, 0n) !== funds.amount)
            throw new Error("Unexpected batch");
          const pending = await w.journal("payout", batch).intent();
          if (!pending) {
            const held = tokenAmount(await c.chain.getAccountData(funds.source));
            if (held < funds.amount) throw new TopUpShort(m, funds.amount, held);
          }
          const signature = await c.submit(w, { action: "payout", batch, holders }, pending ? undefined : ixs);
          if (!signature) throw new Pending();
          return signature;
        },
      },
    });
    try {
      if (!progress.create) {
        if (!progress.ready || Date.now() / 1000 >= j.startPinnedAt - 30) return false;
        if ((await keeper.marketState(market)) !== "missing") throw new Error("Existing unjournaled market");
        await keeper.createUpOrDown(job);
        return false;
      }
      if (progress.settle) {
        await keeper.resumeTopUp(market);
        await w.finish();
        return true;
      }
      const now = await c.chain.getClockUnix();
      if (now < j.startPinnedAt) return false;
      if (now < w.plan.endPinnedAt) {
        if (!progress.seed) await keeper.seed({ market, startPinnedAt: j.startPinnedAt });
        return false;
      }
      await keeper.resolve({ market, startPinnedAt: j.startPinnedAt, endPinnedAt: w.plan.endPinnedAt });
      await w.finish();
      return true;
    } catch (e) {
      if (e instanceof Pending || (e instanceof Error && /not finalized|no Reading/.test(e.message))) return false;
      throw e;
    }
  };
}
