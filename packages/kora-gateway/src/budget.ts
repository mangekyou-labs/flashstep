/** Per-wallet and demo-wide allowances, in memory. Kora checks payer outflow and network fees separately, so the lamport total is ours. */
export type BudgetLimits = { perWalletTxs: number; demoTxs: number; demoLamports: bigint; windowSecs: number };
export type Reservation = { ok: true; release(): void } | { ok: false; reason: string };

type Entry = { wallet: string; lamports: bigint; at: number };

export function createBudget(limits: BudgetLimits, now: () => number = () => Date.now() / 1000) {
  let entries: Entry[] = [];
  return {
    reserve(wallet: string, lamports: bigint): Reservation {
      const t = now();
      entries = entries.filter(e => e.at > t - limits.windowSecs);
      if (entries.filter(e => e.wallet === wallet).length >= limits.perWalletTxs) return { ok: false, reason: "this wallet has used its sponsored transactions for now" };
      if (entries.length >= limits.demoTxs) return { ok: false, reason: "the demo has used its sponsored transactions for now" };
      if (entries.reduce((sum, e) => sum + e.lamports, 0n) + lamports > limits.demoLamports) return { ok: false, reason: "the demo has used its sponsored lamports for now" };
      const entry = { wallet, lamports, at: t };
      entries.push(entry);
      return { ok: true, release: () => void (entries = entries.filter(e => e !== entry)) };
    },
  };
}
