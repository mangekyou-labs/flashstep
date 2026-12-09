import {
  appendTransactionMessageInstruction,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  partiallySignTransaction,
  address,
} from "@solana/kit";
import { describe, expect, it } from "vitest";

/** What Kora needs from us: a v0 transaction whose fee payer is Kora's key, already signed by the Trader's wallet, with Kora's slot left empty. */
describe("a Trader-signed v0 transaction for Kora to co-sign", () => {
  it("has Kora as fee payer with an empty slot and the Trader's signature present", async () => {
    const trader = await generateKeyPairSigner();
    const kora = await generateKeyPairSigner();
    const memo = { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), accounts: [{ address: trader.address, role: 3 as const, signer: trader }], data: new Uint8Array([1]) };
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      m => setTransactionMessageFeePayer(kora.address, m),
      m => setTransactionMessageLifetimeUsingBlockhash({ blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never, lastValidBlockHeight: 1n }, m),
      m => appendTransactionMessageInstruction({ programAddress: memo.programAddress, accounts: [{ address: trader.address, role: 3 }], data: memo.data }, m),
    );
    const tx = compileTransaction(msg);
    expect(msg.version).toBe(0);
    expect(Object.keys(tx.signatures)).toEqual([kora.address, trader.address]);

    const signed = await partiallySignTransaction([trader.keyPair], tx);
    expect(signed.signatures[kora.address]).toBeNull();
    expect(signed.signatures[trader.address]).not.toBeNull();
    expect(getBase64EncodedWireTransaction(signed).length).toBeGreaterThan(100);
  });
});
