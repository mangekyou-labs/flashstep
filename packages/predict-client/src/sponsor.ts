import {
  type Address, getBase64EncodedWireTransaction, getBase64Encoder, getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress, getTransactionDecoder, isAddress, verifySignature,
} from "@solana/kit";
import type { ClaimTerms } from "./claim.ts";
import { DEVNET_CHAIN } from "./wallet.ts";
import { within } from "./within.ts";

export type StreamSponsor = {
  getFeePayer(): Promise<Address>;
  coSign(feePayer: Address, walletSignedWire: string): Promise<string>;
};

/** A sponsor that also says what a claim must give back to it. */
export type ClaimSponsor = StreamSponsor & { getClaimTerms(trader: Address, market: Address): Promise<ClaimTerms> };

export const SPONSOR_UNAVAILABLE = "Demo fee sponsorship is unavailable.";

/** Privy did not answer, which is not the same as being signed out. */
const SIGN_IN_UNCHECKED = "Your sign-in could not be checked. Nothing was sent. Wait a moment and try again.";

export type SignDevnetTransaction = (wire: Uint8Array, chain: typeof DEVNET_CHAIN) => Promise<Uint8Array>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>) {
  return a.length === b.length && Uint8Array.from(a).every((byte, i) => byte === b[i]);
}

/**
 * The browser-facing Kora endpoint only discovers a payer, states a claim's terms and co-signs. The caller owns submission.
 * `getAuthToken` returns the signed-in user's Privy identity token (null when signed out). The gateway checks it, and
 * that the Trader is the user's own embedded wallet, before it sponsors anything.
 */
export function koraStreamSponsor(url: string, fetchFn: typeof fetch = fetch, getAuthToken?: () => Promise<string | null>): ClaimSponsor {
  async function call(id: number, method: string, params: [] | Record<string, string | boolean>) {
    const token = getAuthToken ? await within(10_000, SIGN_IN_UNCHECKED, getAuthToken().catch(() => { throw new Error(SIGN_IN_UNCHECKED); })) : undefined;
    if (token === null) throw new Error("Sign in to use the demo fee sponsor.");
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new Error(`${SPONSOR_UNAVAILABLE} Kora could not be reached.`);
    });
    if (!response.ok) throw new Error(`${SPONSOR_UNAVAILABLE} Kora ${method} returned HTTP ${response.status}.`);
    const reply: unknown = await response.json().catch(() => null);
    if (!isRecord(reply) || reply.jsonrpc !== "2.0" || reply.id !== id) {
      throw new Error(`${SPONSOR_UNAVAILABLE} Kora ${method} returned an invalid response.`);
    }
    if ("error" in reply) {
      const message = isRecord(reply.error) && typeof reply.error.message === "string" ? reply.error.message : "Unknown error.";
      throw new Error(`The demo fee sponsor refused the request. Kora ${method}: ${message}`);
    }
    if (!isRecord(reply.result)) throw new Error(`${SPONSOR_UNAVAILABLE} Kora ${method} returned no result.`);
    return reply.result;
  }

  return {
    async getFeePayer() {
      const { signer_address: payer } = await call(1, "getPayerSigner", []);
      if (typeof payer !== "string" || !isAddress(payer)) {
        throw new Error(`${SPONSOR_UNAVAILABLE} Kora returned an invalid fee payer.`);
      }
      return payer;
    },
    async getClaimTerms(trader, market) {
      const { missing, refund_lamports: refund } = await call(3, "getClaimTerms", { trader, market });
      if (!Array.isArray(missing) || !missing.every(side => side === "yes" || side === "no") || typeof refund !== "string" || !/^\d{1,19}$/.test(refund)) {
        throw new Error(`${SPONSOR_UNAVAILABLE} Its answer about this claim is invalid.`);
      }
      return { missing, refundLamports: BigInt(refund) };
    },
    async coSign(payer, walletSignedWire) {
      const { signed_transaction: wire, signer_pubkey: signer } = await call(2, "signTransaction", {
        transaction: walletSignedWire,
        signer_key: payer,
        // Kora simulates before adding the missing payer signature.
        sig_verify: false,
      });
      if (typeof wire !== "string" || !wire || signer !== payer) {
        throw new Error("The demo fee sponsor returned an invalid co-sign result.");
      }
      return wire;
    },
  };
}

export function assertDistinctFeePayer(payer: Address, trader: Address): void {
  if (payer === trader) throw new Error("The demo fee sponsor must use a fee payer distinct from the Trader.");
}

export async function getStreamFeePayer(sponsor: StreamSponsor, trader: Address): Promise<Address> {
  const payer = await sponsor.getFeePayer();
  assertDistinctFeePayer(payer, trader);
  return payer;
}

/** Give both signers the same v0 message and return the wire only once both signatures are verified. */
export async function coSignSponsoredTransaction(a: {
  unsignedWire: string;
  trader: Address;
  payer: Address;
  sign: SignDevnetTransaction;
  sponsor: StreamSponsor;
}): Promise<string> {
  const decoder = getTransactionDecoder();
  const unsigned = Uint8Array.from(getBase64Encoder().encode(a.unsignedWire));
  const expected = decoder.decode(unsigned);
  const { messageBytes } = expected;
  const message = getCompiledTransactionMessageDecoder().decode(messageBytes);
  if (message.version !== 0 || message.header.numSignerAccounts !== 2 ||
      message.staticAccounts[0] !== a.payer || message.staticAccounts[1] !== a.trader) {
    throw new Error("The demo transaction must have the sponsor as fee payer and the Trader as the second signer.");
  }
  const [traderPublicKey, payerPublicKey] = await Promise.all([
    getPublicKeyFromAddress(a.trader), getPublicKeyFromAddress(a.payer),
  ]);

  const walletWire = await a.sign(unsigned, DEVNET_CHAIN);
  let walletSigned;
  try {
    walletSigned = decoder.decode(walletWire);
  } catch {
    throw new Error("The wallet returned an invalid demo transaction.");
  }
  const traderSignature = walletSigned.signatures[a.trader];
  if (!sameBytes(messageBytes, walletSigned.messageBytes) || walletSigned.signatures[a.payer] !== null ||
      !traderSignature || !await verifySignature(traderPublicKey, traderSignature, messageBytes)) {
    throw new Error("The wallet did not sign the original v0 transaction for this Trader.");
  }

  const wire = await a.sponsor.coSign(a.payer, getBase64EncodedWireTransaction(walletSigned));
  let coSigned;
  try {
    coSigned = decoder.decode(getBase64Encoder().encode(wire));
  } catch {
    throw new Error("The demo fee sponsor returned an invalid signed transaction.");
  }
  if (!sameBytes(messageBytes, coSigned.messageBytes)) throw new Error("The demo fee sponsor changed the v0 transaction.");
  const returnedTraderSignature = coSigned.signatures[a.trader];
  if (!returnedTraderSignature || !sameBytes(traderSignature, returnedTraderSignature)) {
    throw new Error("The demo fee sponsor did not preserve the verified wallet signature.");
  }
  const payerSignature = coSigned.signatures[a.payer];
  if (!payerSignature || !await verifySignature(payerPublicKey, payerSignature, messageBytes)) {
    throw new Error("The demo fee sponsor did not provide a valid fee-payer signature.");
  }
  return getBase64EncodedWireTransaction(coSigned);
}
