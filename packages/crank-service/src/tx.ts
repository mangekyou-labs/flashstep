/** Building and signing a v0 transaction. v0, not v1: Kora rejects v1 and the whole stack stays on one version. */
import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from "@solana/kit";

export type Blockhash = { blockhash: string; lastValidBlockHeight: bigint };

export async function buildWireTx(signer: TransactionSigner, ixs: Instruction[], blockhash: Blockhash): Promise<string> {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    m => setTransactionMessageFeePayerSigner(signer, m),
    m => setTransactionMessageLifetimeUsingBlockhash(blockhash as never, m),
    m => appendTransactionMessageInstructions(ixs, m),
  );
  return getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(msg));
}
