/** Is every RPC we would use on Devnet? Asked of the chain itself, by genesis hash: a URL can say anything. */
import { createSolanaRpc } from "@solana/kit";

export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** `wrong`: some RPC answered with another cluster's hash. `unreadable`: none did, but not all of them answered. */
export type ClusterVerdict = "devnet" | "wrong" | "unreadable";

/** Asks every URL afresh on each call. Never throws: errors carry provider URLs and keys, so they stay here. */
export function clusterCheck(urls: readonly string[], timeoutMs = 5000): () => Promise<ClusterVerdict> {
  const unique = [...new Set(urls)];
  const ask = async (url: string) => (await createSolanaRpc(url).getGenesisHash().send({ abortSignal: AbortSignal.timeout(timeoutMs) })) as string;
  return async () => {
    const answers = await Promise.allSettled(unique.map(ask));
    if (answers.some(a => a.status === "fulfilled" && a.value !== DEVNET_GENESIS_HASH)) return "wrong";
    return answers.length > 0 && answers.every(a => a.status === "fulfilled") ? "devnet" : "unreadable";
  };
}
