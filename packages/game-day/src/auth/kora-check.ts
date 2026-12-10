import {
  AccountRole, address, appendTransactionMessageInstruction, compileTransaction, createTransactionMessage,
  getBase64EncodedWireTransaction, pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type Blockhash,
} from "@solana/kit";
import { coSignSponsoredTransaction, getStreamFeePayer, koraStreamSponsor } from "@flashstep/predict-client";

const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/** Runs the dev-only memo check through the same co-signing path used for demo trades. */
export async function checkKoraCosign({
  koraUrl, trader, getBlockhash, sign, getAuthToken, fetchFn = fetch,
}: {
  koraUrl: string;
  trader: string;
  getBlockhash: () => Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }>;
  sign: (wire: Uint8Array, chain: string) => Promise<Uint8Array>;
  /** The signed-in user's Privy identity token, which the Kora gateway requires. */
  getAuthToken: () => Promise<string | null>;
  fetchFn?: typeof fetch;
}) {
  const traderAddress = address(trader);
  const sponsor = koraStreamSponsor(koraUrl, fetchFn, getAuthToken);
  const payer = await getStreamFeePayer(sponsor, traderAddress);
  const blockhash = await getBlockhash();
  const memo = compileTransaction(pipe(
    createTransactionMessage({ version: 0 }),
    m => setTransactionMessageFeePayer(payer, m),
    m => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    m => appendTransactionMessageInstruction({
      programAddress: MEMO,
      accounts: [{ address: traderAddress, role: AccountRole.READONLY_SIGNER }],
      data: new TextEncoder().encode("privy+kora check"),
    }, m),
  ));
  await coSignSponsoredTransaction({
    unsignedWire: getBase64EncodedWireTransaction(memo), trader: traderAddress, payer, sign, sponsor,
  });
  return payer;
}
