import type { BudgetLimits, Reservation } from "./budget.ts";

type Database = {
  prepare(sql: string): {
    bind(...values: (string | number)[]): { run(): Promise<{ meta: { changes: number } }> };
  };
};

/** Worker only. A lost signing response consumes its allowance for the full window.
 * Message IDs remain spent even when their allowance rolls out of the window. */
export function d1Budget(db: Database, limits: BudgetLimits) {
  const { perWalletTxs, demoTxs, perWalletAtas, demoLamports, windowSecs } = limits;
  if (
    ![perWalletTxs, demoTxs, perWalletAtas, windowSecs].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    windowSecs === 0 ||
    demoLamports < 0n ||
    demoLamports > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error("Invalid sponsor limits");
  }
  return {
    async reserve(wallet: string, lamports: bigint, atas: number, message: string): Promise<Reservation> {
      if (
        !/^[a-f0-9]{64}$/.test(message) ||
        lamports < 0n ||
        lamports > demoLamports ||
        !Number.isSafeInteger(atas) ||
        atas < 0
      ) {
        return { ok: false, reason: "invalid sponsor request" };
      }
      const result = await db
        .prepare(
          `INSERT INTO sponsored(message,wallet,lamports,atas,at)
        SELECT ?,?,?,?,unixepoch('subsec') FROM (
          SELECT count(*) AS total, count(*) FILTER (WHERE wallet=?) AS mine,
            coalesce(sum(atas) FILTER (WHERE wallet=?),0) AS accounts,
            coalesce(sum(lamports),0) AS spent FROM sponsored WHERE at > unixepoch('subsec')-?
        ) WHERE total < ? AND mine < ? AND accounts <= ? AND spent <= ?
        ON CONFLICT(message) DO NOTHING`,
        )
        .bind(
          message,
          wallet,
          Number(lamports),
          atas,
          wallet,
          wallet,
          windowSecs,
          demoTxs,
          perWalletTxs,
          perWalletAtas - atas,
          Number(demoLamports - lamports),
        )
        .run();
      return result.meta.changes === 1
        ? { ok: true, release: () => {} }
        : { ok: false, reason: "message already reserved or sponsorship limit reached" };
    },
  };
}
