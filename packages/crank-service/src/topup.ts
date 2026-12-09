/** Real-chain pieces of the Split top-up: reading YES holders over RPC, and a JSON-file store for the published snapshot. */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { type Address, createSolanaRpc } from "@solana/kit";
import type { Holder, TopUpSnapshot, TopUpStore } from "./keeper.ts";

/** Every SPL token account of `mint`: owner at byte 32, amount at byte 64 of the 165-byte account. */
export function rpcYesHolders(url: string) {
  const rpc = createSolanaRpc(url);
  return async (mint: Address): Promise<Holder[]> => {
    const accts = await rpc
      .getProgramAccounts("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address, {
        encoding: "jsonParsed",
        commitment: "confirmed",
        filters: [{ dataSize: 165n }, { memcmp: { offset: 0n, bytes: mint as never, encoding: "base58" } }],
      })
      .send();
    return accts.map(a => {
      const info = (a.account.data as any).parsed.info;
      return { owner: info.owner as Address, amount: BigInt(info.tokenAmount.amount) };
    });
  };
}

const ser = (s: TopUpSnapshot) => JSON.stringify(s, (_k, v) => (typeof v === "bigint" ? `${v}n` : v), 2);
const de = (t: string): TopUpSnapshot => JSON.parse(t, (_k, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));

/** One `<market>.json` per Split: the snapshot (slot, holders, amounts, done flags) that the app shows and the Check reads. Serve the directory publicly. */
export function fileTopUpStore(dir: string): TopUpStore {
  mkdirSync(dir, { recursive: true });
  const f = (m: string) => join(dir, `${m}.json`);
  return {
    load: async m => (existsSync(f(m)) ? de(readFileSync(f(m), "utf8")) : null),
    save: async s => void writeFileSync(f(s.market), ser(s)),
  };
}
