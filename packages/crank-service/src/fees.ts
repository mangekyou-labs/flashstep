/** Priority fees: the 75th percentile of recent fees on the written accounts, under a hard cap per Reading. */

/** Nearest-rank 75th percentile. 0 with no data. */
export function percentile75(fees: readonly number[]): number {
  if (fees.length === 0) return 0;
  const sorted = [...fees].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.75) - 1];
}

export type Fee = { microLamportsPerCu: number; priorityLamports: number; totalLamports: number };

export type FeeGovernorConfig = {
  /** Hard cap for everything this Reading pays in fees (base and priority). */
  capLamports: number;
  /** Compute-unit limit each Sample transaction sets. */
  cuLimit: number;
  baseFeeLamports: number;
  /** About one a slot over the lookback. Their base fees are set aside before any priority. */
  expectedTxs: number;
};

/**
 * Hands out a priority price per Sample, never letting the Reading spend past its cap. The base
 * fee of every transaction still to come is reserved first, so late Samples can always be paid.
 */
export class FeeGovernor {
  spentLamports = 0;
  private sent = 0;
  private readonly c: FeeGovernorConfig;
  constructor(c: FeeGovernorConfig) {
    this.c = c;
  }

  next(p75MicroLamportsPerCu: number): Fee {
    const remainingTxs = Math.max(1, this.c.expectedTxs - this.sent);
    const room = this.c.capLamports - this.spentLamports - remainingTxs * this.c.baseFeeLamports;
    // lamports per transaction available for priority; spread what is left over the txs to come
    const perTx = Math.max(0, Math.floor(room / remainingTxs));
    const want = Math.max(0, Math.floor(p75MicroLamportsPerCu));
    const affordable = Math.floor((perTx * 1_000_000) / this.c.cuLimit);
    const price = Math.min(want, affordable);
    const priorityLamports = Math.floor((price * this.c.cuLimit) / 1_000_000);
    return { microLamportsPerCu: price, priorityLamports, totalLamports: this.c.baseFeeLamports + priorityLamports };
  }

  record(fee: Fee): void {
    this.sent++;
    this.spentLamports += fee.totalLamports;
  }
}
