/** Real-chain pieces of the Split top-up: reading YES holders over RPC, and a JSON-file store for the published snapshot. */
import { link, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { type Address, createSolanaRpc, getSignatureFromTransaction, getTransactionDecoder, signature, type TransactionSigner } from "@solana/kit";
import { buildWireTx } from "./tx.ts";
import type { TopUpConfig, TopUpSnapshot, TopUpStore } from "./keeper.ts";

/** Every SPL token account of `mint`: owner at byte 32, amount at byte 64 of the 165-byte account. */
export function rpcYesHolders(url: string) {
  const rpc = createSolanaRpc(url);
  return async (mint: Address, minSlot: number) => {
    const { context, value } = await rpc
      .getProgramAccounts("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address, {
        encoding: "jsonParsed",
        withContext: true,
        minContextSlot: BigInt(minSlot),
        commitment: "confirmed",
        filters: [{ dataSize: 165n }, { memcmp: { offset: 0n, bytes: mint as never, encoding: "base58" } }],
      })
      .send();
    const holders = value.map(a => {
      const info = (a.account.data as any).parsed.info;
      return { owner: info.owner as Address, amount: BigInt(info.tokenAmount.amount) };
    });
    return { slot: Number(context.slot), holders };
  };
}

const ser = (s: TopUpSnapshot) => JSON.stringify(s, (_k, v) => (typeof v === "bigint" ? `${v}n` : v), 2);
const de = (t: string): TopUpSnapshot => JSON.parse(t, (_k, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));

/** One `<market>.json` per Split: the snapshot (slot, holders, amounts, done flags) that the app shows and the Check reads. Serve the directory publicly. */
export function fileTopUpStore(dir: string): TopUpStore {
  const f = (m: string) => join(dir, `${m}.json`);
  return {
    async load(m) {
      const raw = await readIfPresent(f(m));
      return raw === null ? null : de(raw);
    },
    async save(s) {
      await mkdir(dir, { recursive: true });
      const temp = `${f(s.market)}.${randomUUID()}.tmp`;
      await writeFile(temp, ser(s));
      await rename(temp, f(s.market));
    },
  };
}

async function readIfPresent(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Journal the signed identity before sending. Ambiguous and expired sends never cause a replacement transfer. */
export function rpcSplitPayout(url: string, signer: TransactionSigner, topUpDir: string): NonNullable<TopUpConfig["payout"]> {
  const rpc = createSolanaRpc(url);
  const dir = join(topUpDir, "pending");
  const timeout = () => ({ abortSignal: AbortSignal.timeout(5000) });
  return async (market, batch, ixs) => {
    const path = join(dir, `${market}-${batch}.json`);
    let raw = await readIfPresent(path);
    if (raw === null) {
      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(timeout());
      const wire = await buildWireTx(signer, ixs, blockhash);
      const temp = `${path}.${randomUUID()}.tmp`;
      await mkdir(dir, { recursive: true });
      await writeFile(temp, JSON.stringify({ wire, blockHeight: String(blockhash.lastValidBlockHeight) }), { flush: true });
      try {
        await link(temp, path); // An overlapping takeover uses the winner's signed transaction.
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      } finally {
        await unlink(temp);
      }
      raw = await readFile(path, "utf8");
    }
    const { wire, blockHeight } = JSON.parse(raw) as { wire: string; blockHeight: string };
    const sig = signature(getSignatureFromTransaction(getTransactionDecoder().decode(Buffer.from(wire, "base64"))));
    const status = async () => (await rpc.getSignatureStatuses([sig], { searchTransactionHistory: true }).send(timeout())).value[0];
    const settled = (s: Awaited<ReturnType<typeof status>>) => {
      if (s?.confirmationStatus !== "finalized") return false;
      if (s.err) throw new Error(`Split payout ${sig} failed. Reconcile the saved batch before retrying.`);
      return true;
    };
    if (settled(await status())) return sig;
    if (await rpc.getBlockHeight({ commitment: "confirmed" }).send(timeout()) > BigInt(blockHeight)) {
      throw new Error(`Split payout ${sig} expired without a finalized result. Reconcile the saved batch before retrying.`);
    }
    await rpc.sendTransaction(wire as never, { encoding: "base64", maxRetries: 3n }).send(timeout()).catch(() => {});
    if (settled(await status())) return sig;
    throw new Error(`Split payout ${sig} is awaiting finalization.`);
  };
}
