/**
 * Finds a signed Pyth SOL/USD price from a past moment, for a Reading nobody finalized in time.
 *
 * Pyth's own API needs a paid key, but the sponsored feed is updated on chain every few seconds, and
 * each update leaves its whole signed message in two public transactions: one writes and verifies the
 * VAA with Wormhole, the next posts the price from it. This reads those back. Nothing here is trusted:
 * the receiver verifies the signatures again when the update is posted, and the Readings program
 * checks the feed and the publish time.
 */
import { type Address, getBase58Encoder } from "@solana/kit";
import { instructionTag, PYTH_PUSH_ORACLE, PYTH_SOL_USD_FEED_HEX, sponsoredSolUsdFeed, WORMHOLE_PROGRAM } from "./programs.ts";
import { PYTH_MAX_SKEW_SECS } from "./pyth.ts";

export type SignedUpdate = {
  vaa: Uint8Array;
  guardianSet: Address;
  /** The receiver's `PostUpdateParams`, as they were posted: the price message, its Merkle proof and the treasury id. */
  postParams: Uint8Array;
  publishTime: number;
};

/**
 * The signed update published nearest the pin, or null if the chain's history has none within the program's limit.
 * Pass the same `tried` for every search of one Reading: it holds the transactions already looked at, so the next
 * search goes on from there and gives another update, not one that did not work. It starts over once all were tried.
 */
export type PythHistory = { updateNear(pinnedAt: number, tried?: Set<string>): Promise<SignedUpdate | null> };

type SignatureInfo = { signature: string; blockTime: number | null; err: unknown };
type RawInstruction = { programIdIndex: number; accounts: number[]; data: string };
export type RawTransaction = {
  meta: { err: unknown; loadedAddresses?: { writable: string[]; readonly: string[] } } | null;
  transaction: { message: { accountKeys: string[]; instructions: RawInstruction[] } };
};

export type HistoryRpc = {
  getSlot(): Promise<number>;
  /** Null for a slot with no block. */
  getBlockTime(slot: number): Promise<number | null>;
  /** Any one transaction signature of the block, or null if there is no block. */
  getBlockSignature(slot: number): Promise<string | null>;
  /** Newest first, starting below `before`. */
  getSignatures(a: Address, before: string | undefined, limit: number): Promise<SignatureInfo[]>;
  getTransaction(signature: string): Promise<RawTransaction | null>;
};

const base58 = getBase58Encoder();
const startsWith = (d: Uint8Array, tag: Uint8Array) => d.length >= tag.length && tag.every((b, i) => d[i] === b);
const view = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);

function* instructionsOf(tx: RawTransaction, program: Address) {
  const keys = [...tx.transaction.message.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
  for (const i of tx.transaction.message.instructions)
    if (keys[i.programIdIndex] === program) yield { data: Uint8Array.from(base58.encode(i.data)), accounts: i.accounts.map(a => keys[a] as Address) };
}

const UPDATE_PRICE_FEED = instructionTag("update_price_feed");
const WRITE_ENCODED_VAA = instructionTag("write_encoded_vaa");
const VERIFY_ENCODED_VAA = instructionTag("verify_encoded_vaa_v1");

/** `PostUpdateParams` at the start of `d`: message (length u32), Merkle proof (count u32, 20 bytes each), treasury id u8. */
function readPostParams(d: Uint8Array): Uint8Array | null {
  if (d.length < 4) return null;
  const proofAt = 4 + view(d).getUint32(0, true);
  if (d.length < proofAt + 4) return null;
  const end = proofAt + 4 + view(d).getUint32(proofAt, true) * 20 + 1;
  return d.length < end ? null : d.slice(0, end);
}

/**
 * `update_price_feed`: tag 8, `PostUpdateParams`, shard u16, feed id 32. Anyone may send one, and the program
 * ignores bytes added after these, so the length is read from the fields and never from the end of the data.
 */
export function decodeFeedUpdate(tx: RawTransaction): { encodedVaa: Address; postParams: Uint8Array; publishTime: number } | null {
  for (const { data, accounts } of instructionsOf(tx, PYTH_PUSH_ORACLE)) {
    if (!startsWith(data, UPDATE_PRICE_FEED) || accounts.length < 3) continue;
    const postParams = readPostParams(data.subarray(8));
    // The price message: length u32, then big-endian type u8 (0 = price), feed id 32, price, confidence, exponent, publish time.
    if (!postParams || view(postParams).getUint32(0, true) < 61 || postParams[4] !== 0) continue;
    if (Buffer.from(postParams.subarray(5, 37)).toString("hex") !== PYTH_SOL_USD_FEED_HEX) continue;
    return { encodedVaa: accounts[2], postParams, publishTime: Number(view(postParams).getBigInt64(57)) };
  }
  return null;
}

/** The VAA bytes written to `encodedVaa`, and the guardian set it was verified against. Null if any part is missing. */
export function decodeVaaWrites(txs: readonly RawTransaction[], encodedVaa: Address): { vaa: Uint8Array; guardianSet: Address } | null {
  const parts: { index: number; bytes: Uint8Array }[] = [];
  let guardianSet: Address | null = null;
  for (const tx of txs)
    for (const { data, accounts } of instructionsOf(tx, WORMHOLE_PROGRAM)) {
      if (accounts[1] !== encodedVaa) continue;
      if (startsWith(data, VERIFY_ENCODED_VAA) && accounts[2]) guardianSet = accounts[2];
      if (!startsWith(data, WRITE_ENCODED_VAA) || data.length < 16) continue;
      const bytes = data.slice(16);
      if (view(data).getUint32(12, true) !== bytes.length) return null;
      parts.push({ index: view(data).getUint32(8, true), bytes });
    }
  parts.sort((a, b) => a.index - b.index);
  const vaa = Uint8Array.from(parts.flatMap(p => [...p.bytes]));
  let at = 0;
  for (const p of parts) {
    if (p.index !== at) return null;
    at += p.bytes.length;
  }
  return guardianSet && vaa.length > 0 ? { vaa, guardianSet } : null;
}

/** An update lands a moment after it is published, so look a little past the last one that could count. */
const LANDING_SECS = 15;
/** Most transactions on the feed only read it. This bounds how many one search opens; the next goes on from there. */
const MAX_OPENED = 300;
/** Pages of 1000 signatures. Anyone can add to the feed's history, so it is bounded, well above its normal traffic. */
const MAX_PAGES = 20;

export function sponsoredFeedHistory(rpc: HistoryRpc): PythHistory {
  /** A signature just after `unix`, to start the feed's history from. Undefined = start from now. */
  async function cursorAfter(unix: number): Promise<string | undefined> {
    const at = async (from: number) => {
      for (let slot = from; slot < from + 20; slot++) {
        const time = await rpc.getBlockTime(slot);
        if (time !== null) return { slot, time };
      }
      throw new Error(`no block near slot ${from}`);
    };
    const tip = await at((await rpc.getSlot()) - 32);
    if (tip.time <= unix) return undefined;
    let here = tip;
    let secsPerSlot = 0.4; // then measured: clusters differ and change
    for (let i = 0; i < 12 && !(here.time >= unix && here.time <= unix + 20); i++) {
      const guess = Math.max(0, Math.min(tip.slot, here.slot - Math.round((here.time - unix - 5) / secsPerSlot)));
      const next = await at(guess);
      if (next.slot !== here.slot && next.time !== here.time) secsPerSlot = Math.max(0.05, (here.time - next.time) / (here.slot - next.slot));
      here = next;
    }
    if (here.time < unix) throw new Error("could not find the block after the pin");
    for (let slot = here.slot; slot < here.slot + 20; slot++) {
      const s = await rpc.getBlockSignature(slot);
      if (s) return s;
    }
    throw new Error(`no transactions near slot ${here.slot}`);
  }

  async function updateNear(pinnedAt: number, tried: Set<string>): Promise<SignedUpdate | null> {
    const feed = await sponsoredSolUsdFeed();
    const until = pinnedAt + PYTH_MAX_SKEW_SECS + LANDING_SECS;
    const near: { signature: string; blockTime: number }[] = [];
    for (let before = await cursorAfter(until), page = 0; page < MAX_PAGES; page++) {
      const got = await rpc.getSignatures(feed, before, 1000);
      for (const s of got) if (!s.err && s.blockTime !== null && s.blockTime >= pinnedAt - PYTH_MAX_SKEW_SECS && s.blockTime <= until) near.push({ signature: s.signature, blockTime: s.blockTime });
      const oldest = got.at(-1);
      if (!oldest || got.length < 1000 || (oldest.blockTime ?? Infinity) < pinnedAt - PYTH_MAX_SKEW_SECS) break;
      before = oldest.signature;
    }
    near.sort((a, b) => Math.abs(a.blockTime - pinnedAt) - Math.abs(b.blockTime - pinnedAt));
    const untried = near.filter(s => !tried.has(s.signature));
    for (const { signature } of untried.slice(0, MAX_OPENED)) {
      const tx = await rpc.getTransaction(signature);
      if (!tx) continue;
      const update = decodeFeedUpdate(tx);
      if (!update) tried.add(signature);
      if (!update || Math.abs(update.publishTime - pinnedAt) > PYTH_MAX_SKEW_SECS) continue;
      const writes = await rpc.getSignatures(update.encodedVaa, undefined, 20);
      const txs = await Promise.all(writes.filter(s => !s.err).map(s => rpc.getTransaction(s.signature)));
      tried.add(signature);
      const vaa = decodeVaaWrites(txs.filter(t => t !== null), update.encodedVaa);
      if (vaa) return { ...vaa, postParams: update.postParams, publishTime: update.publishTime };
    }
    if (untried.length <= MAX_OPENED) tried.clear();
    return null;
  }

  // One search at a time: after a restart many Readings may be late at once, and each search is many reads.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    updateNear(pinnedAt, tried = new Set()) {
      const run = queue.then(() => updateNear(pinnedAt, tried));
      queue = run.catch(() => {});
      return run;
    },
  };
}

/** `HistoryRpc` over JSON-RPC. Waits out rate limits: this work is late already, and a public RPC allows few reads a second. */
export function historyRpc(url: string, o: { fetchFn?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): HistoryRpc {
  const fetchFn = o.fetchFn ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const NO_BLOCK = new Set([-32004, -32007, -32009]);
  async function call<T>(method: string, params: unknown[], noBlock?: T): Promise<T> {
    for (let i = 0; i < 6; i++) {
      const r = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      if (r.status === 429) {
        await sleep(1000 * 2 ** i);
        continue;
      }
      const j = (await r.json()) as { result?: T; error?: { code: number; message: string } };
      if (j.error) {
        if (noBlock !== undefined && NO_BLOCK.has(j.error.code)) return noBlock;
        throw new Error(`${method}: ${j.error.message}`);
      }
      return j.result as T;
    }
    throw new Error(`${method}: rate limited`);
  }
  const commitment = "confirmed";
  return {
    getSlot: () => call("getSlot", [{ commitment }]),
    getBlockTime: slot => call<number | null>("getBlockTime", [slot], null),
    async getBlockSignature(slot) {
      const b = await call<{ signatures?: string[] } | null>("getBlock", [slot, { transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: 1, commitment }], null);
      return b?.signatures?.[0] ?? null;
    },
    getSignatures: (a, before, limit) => call("getSignaturesForAddress", [a, { limit, commitment, ...(before ? { before } : {}) }]),
    getTransaction: signature => call("getTransaction", [signature, { encoding: "json", maxSupportedTransactionVersion: 1, commitment }]),
  };
}
