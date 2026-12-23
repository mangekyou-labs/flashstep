/** The gateway's reads of Devnet. */
import { type Address, createSolanaRpc, getBase64Encoder, type Signature } from "@solana/kit";
import { type ClaimChain, MAX_LOOKUPS } from "./claim-terms.ts";

const abort = () => ({ abortSignal: AbortSignal.timeout(10_000) });

export type GatewayChain = Omit<ClaimChain, "getAccount"> & {
  getAccount(a: Address): Promise<{ owner: Address; lamports: bigint; data: Uint8Array } | null>;
};

export function gatewayChain(url: string): GatewayChain {
  const rpc = createSolanaRpc(url);
  return {
    async getAccount(a) {
      const { value } = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send(abort());
      return value ? { owner: value.owner, lamports: value.lamports, data: Uint8Array.from(getBase64Encoder().encode(value.data[0])) } : null;
    },
    rentFor: async size => await rpc.getMinimumBalanceForRentExemption(BigInt(size)).send(abort()),
    async signatures(a) {
      const found = await rpc.getSignaturesForAddress(a, { limit: MAX_LOOKUPS, commitment: "confirmed" }).send(abort());
      return found.filter(s => s.err === null).map(s => s.signature);
    },
    async transaction(signature) {
      const tx = await rpc.getTransaction(signature as Signature, { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }).send(abort());
      if (!tx?.meta) return null;
      const { meta } = tx;
      const keys = [...tx.transaction.message.accountKeys, ...meta.loadedAddresses?.writable ?? [], ...meta.loadedAddresses?.readonly ?? []];
      const [was, is] = [meta.preTokenBalances, meta.postTokenBalances].map(balances => new Set((balances ?? []).map(b => b.accountIndex)));
      return {
        feePayer: keys[0],
        accounts: keys.map((address, i) => ({ address, before: meta.preBalances[i], after: meta.postBalances[i], wasToken: was.has(i), isToken: is.has(i) })),
      };
    },
  };
}
