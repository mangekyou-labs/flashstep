import {
  AccountRole, address, appendTransactionMessageInstruction, compileTransaction, createTransactionMessage,
  getBase64EncodedWireTransaction, getBase64Encoder, getPublicKeyFromAddress, getTransactionDecoder,
  getTransactionEncoder, isAddress, pipe, setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash, verifySignature,
  type Blockhash,
} from "@solana/kit";

const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>) {
  return a.length === b.length && Uint8Array.from(a).every((byte, i) => byte === b[i]);
}

/** Runs the dev-only memo check. The Kora request asks for a co-signature without broadcasting. */
export async function checkKoraCosign({
  koraUrl, trader, getBlockhash, sign, fetchFn = fetch,
}: {
  koraUrl: string;
  trader: string;
  getBlockhash: () => Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }>;
  sign: (wire: Uint8Array, chain: string) => Promise<Uint8Array>;
  fetchFn?: typeof fetch;
}) {
  const traderAddress = address(trader);
  async function kora(id: number, method: string, params: [] | Record<string, string>) {
    const response = await fetchFn(koraUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Kora ${method} returned HTTP ${response.status}.`);
    const reply: unknown = await response.json().catch(() => null);
    if (!isRecord(reply) || reply.jsonrpc !== "2.0" || reply.id !== id) {
      throw new Error(`Kora ${method} returned an invalid response.`);
    }
    if ("error" in reply) {
      const message = isRecord(reply.error) && typeof reply.error.message === "string" ? reply.error.message : "Unknown error.";
      throw new Error(`Kora ${method} refused: ${message}`);
    }
    if (!isRecord(reply.result)) throw new Error(`Kora ${method} returned no result.`);
    return reply.result;
  }

  const { signer_address: payer } = await kora(1, "getPayerSigner", []);
  if (typeof payer !== "string" || !isAddress(payer) || payer === traderAddress) {
    throw new Error("Kora returned an invalid or non-distinct fee payer.");
  }
  const [blockhash, traderPublicKey, payerPublicKey] = await Promise.all([
    getBlockhash(), getPublicKeyFromAddress(traderAddress), getPublicKeyFromAddress(payer),
  ]);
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

  const decoder = getTransactionDecoder();
  const privyTx = decoder.decode(await sign(Uint8Array.from(getTransactionEncoder().encode(memo)), "solana:devnet"));
  const privySignature = privyTx.signatures[traderAddress];
  if (!sameBytes(memo.messageBytes, privyTx.messageBytes) || privyTx.signatures[payer] !== null ||
      !privySignature || !await verifySignature(traderPublicKey, privySignature, memo.messageBytes)) {
    throw new Error("Privy did not sign the original v0 memo for this Trader.");
  }

  const { signed_transaction: wire, signer_pubkey: signer } = await kora(2, "signTransaction", {
    transaction: getBase64EncodedWireTransaction(privyTx),
    signer_key: payer,
  });
  if (typeof wire !== "string" || !wire || signer !== payer) throw new Error("Kora returned an invalid co-sign result.");
  let coSigned;
  try {
    coSigned = decoder.decode(getBase64Encoder().encode(wire));
  } catch {
    throw new Error("Kora returned an invalid signed transaction.");
  }
  if (!sameBytes(memo.messageBytes, coSigned.messageBytes)) throw new Error("Kora changed the v0 memo.");
  const returnedPrivySignature = coSigned.signatures[traderAddress];
  if (!returnedPrivySignature || !sameBytes(privySignature, returnedPrivySignature)) {
    throw new Error("Kora did not preserve the verified Privy signature.");
  }
  const koraSignature = coSigned.signatures[payer];
  if (!koraSignature || !await verifySignature(payerPublicKey, koraSignature, memo.messageBytes)) {
    throw new Error("Kora did not provide a valid fee-payer signature.");
  }
  return payer;
}
