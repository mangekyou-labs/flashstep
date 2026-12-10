/**
 * Per-wallet and demo-wide allowances, in memory. Kora checks payer outflow and network fees separately, so the lamport
 * total is ours. `perWalletAtas` caps the token accounts the sponsor creates (and pays rent for) per wallet in the window.
 */
export type BudgetLimits = { perWalletTxs: number; demoTxs: number; demoLamports: bigint; perWalletAtas: number; windowSecs: number };
export type Reservation = { ok: true; release(): void } | { ok: false; reason: string };

type Entry = { wallet: string; lamports: bigint; atas: number; at: number };

export function createBudget(limits: BudgetLimits, now: () => number = () => Date.now() / 1000) {
  let entries: Entry[] = [];
  return {
    /** `atas` is how many token accounts this transaction may make the sponsor create. */
    reserve(wallet: string, lamports: bigint, atas = 0): Reservation {
      const t = now();
      entries = entries.filter(e => e.at > t - limits.windowSecs);
      const mine = entries.filter(e => e.wallet === wallet);
      if (mine.length >= limits.perWalletTxs) return { ok: false, reason: "this wallet has used its sponsored transactions for now" };
      if (mine.reduce((sum, e) => sum + e.atas, 0) + atas > limits.perWalletAtas) return { ok: false, reason: "this wallet has used its sponsored token accounts for now" };
      if (entries.length >= limits.demoTxs) return { ok: false, reason: "the demo has used its sponsored transactions for now" };
      if (entries.reduce((sum, e) => sum + e.lamports, 0n) + lamports > limits.demoLamports) return { ok: false, reason: "the demo has used its sponsored lamports for now" };
      const entry = { wallet, lamports, atas, at: t };
      entries.push(entry);
      return { ok: true, release: () => void (entries = entries.filter(e => e !== entry)) };
    },
  };
}
