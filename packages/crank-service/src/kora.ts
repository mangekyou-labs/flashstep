/**
 * Kora, the fee sponsor, for Streamer-signed openings. The Streamer's wallet signs a v0 transaction whose fee payer is
 * Kora's key; the Crank checks that it is exactly the planned opening (and nothing else Kora could be made to pay for),
 * then hands it to Kora, which adds its signature and sends it. `vetOpening` is the only gate: Kora's own allow-list
 * (see packages/solana/scripts/streamer-markets-user-steps.sh) is a second one.
 */
import { discriminator, FORK_PROGRAM } from "@flashstep/predict-client";
import { address, getCompiledTransactionMessageDecoder, getPublicKeyFromAddress, getTransactionDecoder, verifySignature } from "@solana/kit";
import type { ForkPlan } from "./streams.ts";

export type KoraPort = { signAndSend(transactionBase64: string): Promise<{ signature: string }> };

/** Kora's JSON-RPC `signAndSendTransaction` ({ transaction: base64 } -> { signature }). */
export function koraRpc(url: string, o: { apiKey?: string; fetchFn?: typeof fetch } = {}): KoraPort {
  const f = o.fetchFn ?? fetch;
  return {
    async signAndSend(transaction) {
      const r = await f(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(o.apiKey ? { "x-api-key": o.apiKey } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signAndSendTransaction", params: { transaction } }),
      });
      const j = (await r.json().catch(() => ({}))) as { result?: { signature?: string }; error?: { message?: string } };
      if (!j.result?.signature) throw new Error(j.error?.message ?? "Kora did not send the transaction");
      return { signature: j.result.signature };
    },
  };
}

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const eq = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length >= b.length && Array.from({ length: b.length }, (_, i) => a[i] === b[i]).every(Boolean);

export type Vetted = { ok: true } | { ok: false; reason: string };

/** Is `wire` exactly the opening of `plan`, signed by `wallet`, with `feePayer` paying and nothing else of Kora's at stake? */
export async function vetOpening(wire: string, a: { wallet: string; feePayer: string; plan: ForkPlan; forkProgram?: string }): Promise<Vetted> {
  const no = (reason: string): Vetted => ({ ok: false, reason });
  try {
    const tx = getTransactionDecoder().decode(Buffer.from(wire, "base64"));
    const m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    if (m.version === 1) return no("version 1 transactions are not accepted");
    const keys = m.staticAccounts as string[];
    const nSigners = m.header.numSignerAccounts;
    if (keys[0] !== a.feePayer) return no("the fee payer is not Kora's key");
    if (nSigners !== 2 || keys[1] !== a.wallet) return no("the transaction must be signed by the Streamer and Kora only");
    const sig = tx.signatures[address(a.wallet)];
    if (!sig || !(await verifySignature(await getPublicKeyFromAddress(address(a.wallet)), sig, tx.messageBytes))) return no("the Streamer's signature is missing or wrong");

    const program = a.forkProgram ?? FORK_PROGRAM;
    const [dAdvance, dOpen] = await Promise.all([discriminator("advance_rent"), discriminator("open_market")]);
    const opens: bigint[] = [];
    let advances = 0;
    for (const ix of m.instructions) {
      if (ix.accountIndices?.includes(0)) return no("an instruction uses Kora's key");
      const p = keys[ix.programAddressIndex];
      const data = ix.data ?? new Uint8Array();
      if (p === COMPUTE_BUDGET) {
        if (data[0] !== 2) return no("only a compute unit limit is allowed");
        continue;
      }
      if (p !== program) return no("the transaction calls a program that is not the opening");
      if (ix.accountIndices?.[0] !== 1) return no("the Streamer must be the first account of each opening instruction");
      if (eq(data, dAdvance)) advances++;
      else if (eq(data, dOpen)) opens.push(new DataView(data.buffer, data.byteOffset + 8, 8).getBigUint64(0, true));
      else return no("only advance_rent and open_market are allowed");
    }
    if (advances !== 1) return no("exactly one rent advance is needed");
    const want = a.plan.legs.map(l => BigInt(l.marketId));
    if (opens.length !== want.length || opens.some((id, i) => id !== want[i])) return no("the markets are not the ones planned for this Stream");
    return { ok: true };
  } catch (e) {
    return no(`could not read the transaction: ${(e as Error).message}`);
  }
}
