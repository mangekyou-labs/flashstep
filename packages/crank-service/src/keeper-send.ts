/** Signs with the resolver key, sends with preflight on, and waits for the transaction to land. The keeper's transactions are few, so there is no race to the leader here. */
import { createSolanaRpc, type Instruction, type TransactionSigner } from "@solana/kit";
import { buildWireTx } from "./tx.ts";

export function rpcSender(url: string, signer: TransactionSigner, opts: { timeoutMs?: number } = {}) {
  const rpc = createSolanaRpc(url);
  return async (ixs: Instruction[]): Promise<void> => {
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const wire = await buildWireTx(signer, ixs, blockhash);
    const sig = await rpc.sendTransaction(wire as never, { encoding: "base64", maxRetries: 3n }).send().catch((e: any) => {
      throw new Error(`${e.message}\n${(e.cause?.context?.logs ?? e.context?.logs ?? []).join("\n")}`);
    });
    const until = Date.now() + (opts.timeoutMs ?? 30_000);
    while (Date.now() < until) {
      const s = (await rpc.getSignatureStatuses([sig]).send()).value[0];
      if (s?.err) throw new Error(`transaction ${sig} failed: ${JSON.stringify(s.err, (_k, v) => (typeof v === "bigint" ? String(v) : v))}`);
      if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return;
      await new Promise(r => setTimeout(r, 400));
    }
    throw new Error(`transaction ${sig} did not land in time`);
  };
}
