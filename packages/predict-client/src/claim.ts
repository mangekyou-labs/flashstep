/**
 * A sponsored claim. Predict's `claim_winnings` closes the Trader's YES and NO accounts and credits their lamports to
 * the Trader, but the sponsor paid for those accounts. So the claim ends with a transfer of that rent from the Trader
 * back to the sponsor. The claim credits the Trader first, so a Trader with no SOL can pay it.
 */
import { AccountRole, type Address, address, type Instruction } from "@solana/kit";
import { claimWinningsIx, createAtaIdempotentIx, noMintPda, setComputeUnitLimitIx, yesMintPda } from "./instructions.ts";

export type OutcomeSide = "yes" | "no";

/** What the sponsor's gateway says a claim must look like. Only the gateway works this out, so the two always agree. */
export type ClaimTerms = {
  /** Outcome accounts that don't exist, which Predict's claim still needs. The sponsor pays to create them. */
  missing: OutcomeSide[];
  /** What the Trader sends back: the rent the sponsor paid for the accounts this claim closes. 0 for no transfer. */
  refundLamports: bigint;
};

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");

function transferSolIx(from: Address, to: Address, lamports: bigint): Instruction {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true); // System `Transfer`
  view.setBigUint64(4, lamports, true);
  return { programAddress: SYSTEM_PROGRAM, accounts: [{ address: from, role: AccountRole.WRITABLE_SIGNER }, { address: to, role: AccountRole.WRITABLE }], data };
}

/**
 * The whole claim, as the ticket builds it and the gateway rebuilds it. It creates only the outcome accounts named
 * missing: a claim that always created both would, if sent twice, have the sponsor pay for new accounts and then close
 * them to the Trader.
 */
export async function claimInstructions(a: {
  signer: Address; feePayer: Address; market: Address; collateralMint: Address; computeUnits: number; terms: ClaimTerms;
}): Promise<Instruction[]> {
  const outcome = { yes: yesMintPda, no: noMintPda };
  const missing = (["yes", "no"] as const).filter(side => a.terms.missing.includes(side));
  const mints = [...await Promise.all(missing.map(side => outcome[side](a.market))), a.collateralMint];
  return [
    setComputeUnitLimitIx(a.computeUnits),
    ...await Promise.all(mints.map(mint => createAtaIdempotentIx(a.feePayer, a.signer, mint))),
    await claimWinningsIx(a),
    ...(a.terms.refundLamports > 0n ? [transferSolIx(a.signer, a.feePayer, a.terms.refundLamports)] : []),
  ];
}
