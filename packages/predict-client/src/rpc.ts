/** Network adapters: the ticket's simulation port, Predict's faucet, and the trusted send. */
import { type Address, createSolanaRpc, getBase64Encoder } from "@solana/kit";
import type { SimulationPort } from "./trade.ts";
import { assertTrustedRpc } from "./wallet.ts";

const abort = () => ({ abortSignal: AbortSignal.timeout(10_000) });
const b64 = (s: string) => Uint8Array.from(getBase64Encoder().encode(s));

export function rpcSimulationPort(url: string): SimulationPort {
  const rpc = createSolanaRpc(url);
  return {
    async getAccountData(a: Address) {
      const { value } = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send(abort());
      return value ? b64(value.data[0]) : null;
    },
    getLamports: async a => (await rpc.getBalance(a, { commitment: "confirmed" }).send(abort())).value,
    async simulate(wire, watch) {
      const { value } = await rpc
        .simulateTransaction(wire as never, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed", accounts: { addresses: watch, encoding: "base64" } })
        .send(abort());
      return {
        err: value.err,
        logs: [...(value.logs ?? [])],
        unitsConsumed: Number(value.unitsConsumed ?? 0),
        accounts: (value.accounts ?? []).map(a => (a ? b64(a.data[0]) : null)),
        lamports: (value.accounts ?? []).map(a => a?.lamports ?? 0n),
      };
    },
  };
}

/** Predict's faucet: 1,000 mock USDC per claim, one per wallet per hour. Its own key pays the fee, so the Trader needs no SOL for this step. */
export async function claimFaucet(base: string, wallet: string, fetchFn: typeof fetch = fetch): Promise<{ signature: string; amount: number }> {
  const r = await fetchFn(`${base}/api/faucet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet, role: "player" }) });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; signature?: string; amount?: number; error?: string };
  if (!r.ok || !j.ok) throw new Error(j.error ?? `faucet answered ${r.status}`);
  return { signature: j.signature!, amount: j.amount! };
}

/** Sends a signed Stream trade. The URL must be on the trusted list; checked before any request leaves. */
export async function sendThroughTrustedRpc(url: string, trusted: readonly string[], signedWire: string, fetchFn: typeof fetch = fetch): Promise<string> {
  assertTrustedRpc(url, trusted);
  const r = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [signedWire, { encoding: "base64", skipPreflight: false, maxRetries: 3 }] }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json()) as { result?: string; error?: { message: string } };
  if (j.error || !j.result) throw new Error(j.error?.message ?? "empty response");
  return j.result;
}
