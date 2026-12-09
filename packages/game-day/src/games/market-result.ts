/** Jupiter's onchain `MarketResult`: exists only once Polymarket's result is recorded. Claimable flips on it, not on `/positions`. */
import type { MarketOutcome } from "~/screen-model/types";
import { type Address, getProgramDerivedAddress, getUtf8Encoder } from "@solana/kit";

export const JUPITER_PREDICTION_PROGRAM = "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp";
const DISCRIMINATOR = [0xe4, 0x74, 0xc0, 0xea, 0x7d, 0x36, 0x45, 0x8e];
const OUTCOMES: MarketOutcome[] = ["no", "yes", "split", "refund"];

export type ChainOutcome = MarketOutcome;

/** PDA `["market_result", marketIdHash]`, with the 32-hex hash as the seed string. */
export async function marketResultAddress(marketIdHash: string): Promise<Address> {
  const [address] = await getProgramDerivedAddress({
    programAddress: JUPITER_PREDICTION_PROGRAM as Address,
    seeds: [getUtf8Encoder().encode("market_result"), getUtf8Encoder().encode(marketIdHash)],
  });
  return address;
}

export function decodeMarketResult(data: Uint8Array): { marketIdHash: string; outcome: ChainOutcome } | null {
  if (data.length < 45 || !DISCRIMINATOR.every((b, i) => data[i] === b)) return null;
  const len = new DataView(data.buffer, data.byteOffset).getUint32(8, true);
  if (len !== 32 || data.length < 13 + len) return null;
  const outcome = OUTCOMES[data[12 + len]];
  if (!outcome) return null;
  return { marketIdHash: new TextDecoder().decode(data.subarray(12, 12 + len)), outcome };
}

type Rpc = (method: string, params: unknown[]) => Promise<{ value: ({ owner: string; data: string[] } | null)[] }>;

/** One `getMultipleAccounts` for up to 100 hashes. Returns the hashes that have a result. Throws on RPC failure (the caller keeps what it had). */
export async function readMarketResults(hashes: string[], rpc: Rpc): Promise<Record<string, ChainOutcome>> {
  const out: Record<string, ChainOutcome> = {};
  const unique = [...new Set(hashes)];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const addrs = await Promise.all(chunk.map(marketResultAddress));
    const res = await rpc("getMultipleAccounts", [addrs, { encoding: "base64", commitment: "confirmed" }]);
    res.value.forEach((acc, j) => {
      if (!acc || acc.owner !== JUPITER_PREDICTION_PROGRAM) return;
      const d = decodeMarketResult(Uint8Array.from(atob(acc.data[0]), c => c.charCodeAt(0)));
      if (d && d.marketIdHash === chunk[j]) out[d.marketIdHash] = d.outcome;
    });
  }
  return out;
}

/** A JSON-RPC caller over fetch. */
export const jsonRpc =
  (url: string, fetchFn: typeof fetch = fetch): Rpc =>
  async (method, params) => {
    const r = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j = (await r.json()) as { result?: { value: never }; error?: unknown };
    if (!j.result) throw new Error("rpc failed");
    return j.result as never;
  };
