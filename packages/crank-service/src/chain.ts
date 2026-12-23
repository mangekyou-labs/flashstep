/** The Sampler's view of the chain: reads through one RPC, sends through several. */
import { type Address, createSolanaRpc } from "@solana/kit";

export type Chain = {
  getAccountData(a: Address): Promise<Uint8Array | null>;
  getLatestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: bigint }>;
  /** Recent prioritization fees (microlamports per CU) for transactions that wrote these accounts. */
  getRecentFees(writable: readonly Address[]): Promise<number[]>;
  getSlot(): Promise<number>;
  /** The cluster's unix time, from the Clock sysvar. */
  getClockUnix(): Promise<number>;
  /** Lamports an account of this size must hold. Asked of the cluster: it differs and has changed. */
  getRent(size: number): Promise<bigint>;
};

/** A place to send a transaction: one staked (SWQoS) RPC. */
export type Endpoint = { name: string; send(wireBase64: string): Promise<string> };

/** A hung RPC must not stall a slot loop. */
const abort = () => ({ abortSignal: AbortSignal.timeout(5000) });

const CLOCK = "SysvarC1ock11111111111111111111111111111111" as Address;

export function rpcChain(url: string): Chain {
  const rpc = createSolanaRpc(url);
  const getAccountData = async (a: Address) => {
    const { value } = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send(abort());
    return value ? new Uint8Array(Buffer.from(value.data[0], "base64")) : null;
  };
  return {
    getAccountData,
    async getLatestBlockhash() {
      const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(abort());
      return value;
    },
    async getRecentFees(writable) {
      const fees = await rpc.getRecentPrioritizationFees([...writable]).send(abort());
      return fees.map(f => Number(f.prioritizationFee));
    },
    getRent: async size => await rpc.getMinimumBalanceForRentExemption(BigInt(size)).send(abort()),
    getSlot: async () => Number(await rpc.getSlot({ commitment: "confirmed" }).send(abort())),
    async getClockUnix() {
      const d = await getAccountData(CLOCK);
      if (!d) throw new Error("no Clock sysvar");
      return Number(new DataView(d.buffer, d.byteOffset).getBigInt64(32, true));
    },
  };
}

/**
 * Sends with `skipPreflight` and no RPC-side retry: the Sampler sends a fresh one every slot.
 * Plain JSON-RPC rather than Kit's client, so a provider's error text reaches the log intact.
 */
export function rpcEndpoint(name: string, url: string, fetchFn: typeof fetch = fetch): Endpoint {
  let id = 0;
  return {
    name,
    async send(wire) {
      const r = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "sendTransaction", params: [wire, { encoding: "base64", skipPreflight: true, maxRetries: 0 }] }),
        signal: AbortSignal.timeout(5000),
      });
      const j = (await r.json()) as { result?: string; error?: { message: string } };
      if (j.error || !j.result) throw new Error(j.error?.message ?? "empty response");
      return j.result;
    },
  };
}

/** Yields each new slot, polling the chain. The Sampler writes one Sample per slot, so it never needs a Sample twice in a slot. */
export async function* slotTicks(chain: Pick<Chain, "getSlot">, signal: AbortSignal, pollMs = 100): AsyncGenerator<number> {
  let last = -1;
  while (!signal.aborted) {
    try {
      const s = await chain.getSlot();
      if (s > last) {
        last = s;
        yield s;
        continue;
      }
    } catch {
      /* a failed poll is just a missed look; the next one tries again */
    }
    await new Promise(r => setTimeout(r, pollMs));
  }
}
