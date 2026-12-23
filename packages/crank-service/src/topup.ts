/** Real-chain pieces of the Split top-up: reading YES holders over RPC, and a JSON-file store for the published snapshot. */
import { link, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { type Address, createSolanaRpc, getSignatureFromTransaction, getTransactionDecoder, signature, type TransactionSigner } from "@solana/kit";
import { buildWireTx } from "./tx.ts";
import { type TopUpConfig, TopUpShort, type TopUpSnapshot, type TopUpStore } from "./keeper.ts";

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
  const published = (market: Address) => join(dir, `${market}.json`);
  const captured = (market: Address) => join(dir, "snapshots", `${market}.json`);
  async function load(market: Address) {
    const raw = await readIfPresent(published(market));
    const current = raw === null ? null : de(raw);
    if (current && current.slot !== null) return current;
    const baseline = await readIfPresent(captured(market));
    return baseline === null ? current : de(baseline);
  }
  return {
    load,
    async capture(snapshot) {
      const current = await load(snapshot.market);
      if (current && current.slot !== null) return current;
      return de(await writeFirst(captured(snapshot.market), ser(snapshot)));
    },
    async save(snapshot) {
      const path = published(snapshot.market);
      if (snapshot.slot === null) {
        await writeFirst(path, ser(snapshot));
        return;
      }
      await mkdir(dir, { recursive: true });
      const temp = `${path}.${randomUUID()}.tmp`;
      await writeFile(temp, ser(snapshot), { flush: true });
      try {
        await rename(temp, path);
      } finally {
        await unlink(temp).catch(e => {
          if (e.code !== "ENOENT") throw e;
        });
      }
    },
  };
}

async function writeFirst(path: string, raw: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, raw, { flush: true });
  try {
    await link(temp, path);
    return raw;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    return await readFile(path, "utf8");
  } finally {
    await unlink(temp);
  }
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
  type Staged = { wire: string; blockHeight: string; /** Absent in files from before it was kept. */ amount?: string };
  const signatureOf = (wire: string) => signature(getSignatureFromTransaction(getTransactionDecoder().decode(Buffer.from(wire, "base64"))));

  /** What batches already signed may still take from the wallet: neither landed nor expired, so not in its balance yet. */
  async function outstanding(): Promise<bigint> {
    const names = await readdir(dir).catch(e => {
      if (e.code === "ENOENT") return [] as string[];
      throw e;
    });
    const height = await rpc.getBlockHeight({ commitment: "finalized" }).send(timeout());
    const all = await Promise.all(names.filter(n => n.endsWith(".json")).map(async n => JSON.parse((await readIfPresent(join(dir, n)))!) as Staged));
    const live = all.filter(s => BigInt(s.blockHeight) >= height);
    if (live.length === 0) return 0n;
    const { value } = await rpc.getSignatureStatuses(live.map(s => signatureOf(s.wire))).send(timeout());
    return live.reduce((sum, s, i) => (value[i]?.err || /^(confirmed|finalized)$/.test(value[i]?.confirmationStatus ?? "") ? sum : sum + BigInt(s.amount ?? 0)), 0n);
  }

  async function stage(path: string, market: Address, ixs: Parameters<typeof buildWireTx>[1], funds: { source: Address; amount: bigint }) {
    // Checked before signing: a journaled batch that cannot be paid would expire and need an operator.
    // Read before the balance: a batch landing in between is then counted twice and waits a pass, never missed.
    const reserved = await outstanding();
    const { value: account } = await rpc.getAccountInfo(funds.source, { encoding: "base64", commitment: "confirmed" }).send(timeout());
    const held = account ? Buffer.from(account.data[0], "base64").readBigUInt64LE(64) : 0n;
    if (held < funds.amount) throw new TopUpShort(market, funds.amount, held);
    if (held - reserved < funds.amount) throw new Error(`Split payout on ${market} is not signed yet: another one from this wallet is awaiting finalization.`);
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(timeout());
    const wire = await buildWireTx(signer, ixs, blockhash);
    return writeFirst(path, JSON.stringify({ wire, blockHeight: String(blockhash.lastValidBlockHeight), amount: String(funds.amount) } satisfies Staged));
  }

  // One at a time, so that two Splits cannot both count on the same balance.
  let staging: Promise<unknown> = Promise.resolve();
  return async (market, batch, ixs, funds) => {
    const path = join(dir, `${market}-${batch}.json`);
    let raw = await readIfPresent(path);
    if (raw === null) {
      const run = staging.then(async () => (await readIfPresent(path)) ?? stage(path, market, ixs, funds));
      staging = run.catch(() => {});
      raw = await run;
    }
    const { wire, blockHeight } = JSON.parse(raw) as Staged;
    const sig = signatureOf(wire);
    const status = async () => (await rpc.getSignatureStatuses([sig], { searchTransactionHistory: true }).send(timeout())).value[0];
    const settled = (s: Awaited<ReturnType<typeof status>>) => {
      if (s?.confirmationStatus !== "finalized") return false;
      if (s.err) throw new Error(`Split payout ${sig} failed. Reconcile the saved batch before retrying.`);
      return true;
    };
    if (settled(await status())) return sig;
    if (await rpc.getBlockHeight({ commitment: "finalized" }).send(timeout()) > BigInt(blockHeight)) {
      throw new Error(`Split payout ${sig} expired without a finalized result. Reconcile the saved batch before retrying.`);
    }
    await rpc.sendTransaction(wire as never, { encoding: "base64", maxRetries: 3n }).send(timeout()).catch(() => {});
    if (settled(await status())) return sig;
    throw new Error(`Split payout ${sig} is awaiting finalization.`);
  };
}
