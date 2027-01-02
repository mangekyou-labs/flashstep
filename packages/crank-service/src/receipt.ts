import { decodeMarket, isMarketAccount, marketPda, PREDICT_PROGRAM, tokenAta } from "@flashstep/predict-client";
import { createSolanaRpc, signature, type Address } from "@solana/kit";
import type { UpDownJob } from "./streamer-jobs.ts";

export type Proof =
  | { action: "create" | "seed" }
  | { action: "settle"; winner: 1 | 2 }
  | { action: "payout"; batch: number; holders: readonly { owner: Address; paid: bigint }[] };
type Balance = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } };

// Verify the deltas in this exact transaction. Later transfers can change today's balances.
export function payoutMatches(
  accounts: readonly string[],
  before: readonly Balance[],
  after: readonly Balance[],
  mint: Address,
  expected: Map<Address, bigint>,
) {
  if (expected.size < 2) return false;
  for (const [account, amount] of expected) {
    const index = accounts.indexOf(account);
    if (index < 0) return false;
    const pre = before.find((v) => v.accountIndex === index);
    const post = after.find((v) => v.accountIndex === index);
    if (
      !post ||
      post.mint !== mint ||
      (pre && pre.mint !== mint) ||
      BigInt(post.uiTokenAmount.amount) - BigInt(pre?.uiTokenAmount.amount ?? "0") !== amount
    )
      return false;
  }
  return true;
}

export function receiptVerifier(url: string, authority: Address, collateral: Address, job: UpDownJob, proof: Proof) {
  const rpc = createSolanaRpc(url);
  return async (sig: string, slot: bigint) => {
    const market = await marketPda(BigInt(job.marketId));
    const { value } = await rpc
      .getAccountInfo(market, { encoding: "base64", commitment: "finalized", minContextSlot: slot })
      .send({ abortSignal: AbortSignal.timeout(5000) });
    if (!value || value.owner !== PREDICT_PROGRAM) return false;
    const bytes = Buffer.from(value.data[0], "base64");
    if (!isMarketAccount(bytes)) return false;
    const m = decodeMarket(bytes);
    if (
      m.authority !== authority ||
      m.collateralMint !== collateral ||
      m.marketId !== BigInt(job.marketId) ||
      m.endTs !== job.startPinnedAt + job.windowMin * 60
    )
      return false;
    if (proof.action === "create") return true;
    if (proof.action === "seed") return m.lZero > 0n;
    if (proof.action === "settle") return m.resolved && m.winningSide === proof.winner;
    if (proof.action !== "payout" || !m.resolved || m.winningSide !== 2 || !proof.holders.length) return false;
    const tx = await rpc
      .getTransaction(signature(sig), { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 })
      .send({ abortSignal: AbortSignal.timeout(5000) });
    if (
      !tx?.meta ||
      tx.meta.err !== null ||
      tx.slot !== slot ||
      tx.transaction.signatures[0] !== sig ||
      tx.transaction.message.accountKeys[0] !== authority ||
      !tx.meta.preTokenBalances ||
      !tx.meta.postTokenBalances
    )
      return false;
    const expected = new Map<Address, bigint>();
    const source = await tokenAta(authority, collateral);
    let total = 0n;
    for (const h of proof.holders) {
      const dest = await tokenAta(h.owner, collateral);
      if (h.paid <= 0n || expected.has(dest) || dest === source) return false;
      expected.set(dest, h.paid);
      total += h.paid;
    }
    expected.set(source, -total);
    return payoutMatches(
      tx.transaction.message.accountKeys,
      tx.meta.preTokenBalances,
      tx.meta.postTokenBalances,
      collateral,
      expected,
    );
  };
}
