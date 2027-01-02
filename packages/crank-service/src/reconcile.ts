import {
  createSolanaRpc,
  getSignatureFromTransaction,
  getTransactionDecoder,
  signature,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { receiptVerifier, type Proof } from "./receipt.ts";
import type { Window } from "./window-host.ts";
import { FAUCET_DEMO_MINT } from "@flashstep/predict-client";
import { clusterCheck } from "./devnet.ts";
import { buildWireTx } from "./tx.ts";

export type Action = "create" | "seed" | "settle" | "payout";
type Intent = { winner?: 1 | 2; signature: string; lastValidBlockHeight: string; finalized: boolean };
export type Journal = {
  intent(): Promise<Intent | null>;
  stage(signature: string, height: bigint, winner?: 1 | 2): Promise<void>;
  confirm(signature: string): Promise<void>;
};
type Receipt = { confirmationStatus?: string | null; err: unknown; slot: bigint };
type Chain = {
  status(sig: string): Promise<Receipt | null>;
  height(): Promise<bigint>;
  matches(sig: string, slot: bigint): Promise<boolean>;
};

// Do not infer success from expiry or a balance change. A takeover may only reconcile the saved identity.
export async function reconcile(
  journal: Journal,
  chain: Chain,
  send?: () => Promise<{
    winner?: 1 | 2;
    signature: string;
    height: bigint;
    broadcast(): Promise<void>;
  }>,
): Promise<string | null> {
  let intent = await journal.intent();
  if (!intent) {
    if (!send) return null;
    const tx = await send();
    await journal.stage(tx.signature, tx.height, tx.winner);
    // A timeout can mean the transaction landed. Continue with the signed identity.
    await tx.broadcast().catch(() => {});
    intent = { signature: tx.signature, lastValidBlockHeight: String(tx.height), finalized: false };
  }
  if (intent.finalized) return intent.signature;
  const status = await chain.status(intent.signature);
  if (status?.confirmationStatus === "finalized") {
    if (status.err !== null) throw new Error("Finalized transaction failed. Reconcile manually.");
    if (!(await chain.matches(intent.signature, status.slot))) throw new Error("Finalized state mismatch");
    await journal.confirm(intent.signature);
    return intent.signature;
  }
  if ((await chain.height()) > BigInt(intent.lastValidBlockHeight)) throw new Error("Expired without proof. Reconcile manually.");
  return null;
}

// The stored job selects the market. Only the host builds instructions and holds the signer.
export function devnetSender(url: string, signer: TransactionSigner) {
  const rpc = createSolanaRpc(url);
  const verify = clusterCheck([url]);
  const timeout = () => ({ abortSignal: AbortSignal.timeout(5000) });
  return async (window: Window, proof: Proof, ixs?: Instruction[]) => {
    const job = window.plan.job;
    if (!window.plan.synthetic || job.kind !== "updown" || job.windowMin !== 15) throw new Error("Expected synthetic rehearsal");
    const journal = window.journal(proof.action, proof.action === "payout" ? proof.batch : 0);
    const matches = receiptVerifier(url, signer.address, FAUCET_DEMO_MINT, job, proof);
    window.signal.throwIfAborted();
    if ((await verify()) !== "devnet") throw new Error("Devnet required");
    return reconcile(
      journal,
      {
        status: async (sig) =>
          (await rpc.getSignatureStatuses([signature(sig)], { searchTransactionHistory: true }).send(timeout())).value[0],
        height: () => rpc.getBlockHeight({ commitment: "finalized" }).send(timeout()),
        matches,
      },
      ixs
        ? async () => {
            const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(timeout());
            window.signal.throwIfAborted();
            const wire = await buildWireTx(signer, ixs, value);
            const sig = getSignatureFromTransaction(getTransactionDecoder().decode(Buffer.from(wire, "base64")));
            return {
              winner: proof.action === "settle" ? proof.winner : undefined,
              signature: sig,
              height: value.lastValidBlockHeight,
              broadcast: async () => {
                window.signal.throwIfAborted();
                await rpc.sendTransaction(wire as never, { encoding: "base64", maxRetries: 3n }).send(timeout());
              },
            };
          }
        : undefined,
    );
  };
}
