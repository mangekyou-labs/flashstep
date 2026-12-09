import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { address, type Address, createSolanaRpc, getAddressDecoder } from "@solana/kit";
import { TOKEN_PROGRAM } from "@flashstep/predict-client";
import { canonicalPoolAddress, curveAddress, PUMP_AMM_PROGRAM, PUMP_PROGRAM, SYSTEM_PROGRAM, WSOL_MINT } from "./programs.ts";
import { PAIR_INPUT_CAPTURE_SECS, type PairInputs, type PairJob } from "./streamer-jobs.ts";

const CURVE = [23, 183, 248, 55, 96, 216, 172, 96];
const POOL = [241, 154, 109, 4, 17, 177, 109, 188];
const dec = getAddressDecoder();
const key = (d: Uint8Array, at: number) => dec.decode(d.subarray(at, at + 32));
const amount = (d: Uint8Array, at: number) => new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(at, true);
const tagged = (d: Uint8Array, bytes: number[]) => bytes.every((v, i) => d[i] === v);

type Account = { owner: string; data: Uint8Array };
type History = { mint: string; venue: string; pinnedAt: number; currentBuyPath: true; priceHistory: [number, number][] };

async function configuredHistory(dir: string, mint: Address, pinnedAt: number): Promise<History | null> {
  let input: unknown;
  try {
    input = JSON.parse(await readFile(join(dir, `${mint}-${pinnedAt}.json`), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  if (!input || typeof input !== "object") throw new Error("Pair history must be a JSON object.");
  const h = input as Partial<History>;
  const points = h.priceHistory;
  if (h.mint !== mint || typeof h.venue !== "string" || h.pinnedAt !== pinnedAt || h.currentBuyPath !== true ||
    !Array.isArray(points) || points.length < 2 || points[0]?.[0] !== pinnedAt - 3_600 || points.at(-1)?.[0] !== pinnedAt ||
    !points.every((p, i) => Array.isArray(p) && p.length === 2 && Number.isSafeInteger(p[0]) && Number.isFinite(p[1]) &&
      p[1] > 0 && (i === 0 || (p[0] > points[i - 1][0] && p[0] - points[i - 1][0] <= 300)))) {
    throw new Error("Pair history must identify the current buy path and cover its venue's opening hour.");
  }
  return { mint, venue: h.venue, pinnedAt, currentBuyPath: true, priceHistory: points };
}

export async function readPairInputs(a: {
  dir: string; job: PairJob; readAccount: (key: Address) => Promise<Account | null>;
}): Promise<PairInputs | null> {
  const mint = address(a.job.mint);
  const h = await configuredHistory(a.dir, mint, a.job.openingPinnedAt);
  if (!h) return null;
  const curveKey = await curveAddress(mint);
  const curve = await a.readAccount(curveKey);
  if (!curve || curve.owner !== PUMP_PROGRAM || curve.data.length < 115 || !tagged(curve.data, CURVE)) return null;
  const data = curve.data;
  const quoteMint = key(data, 83);
  if (data[81] !== 0 || (quoteMint !== SYSTEM_PROGRAM && quoteMint !== WSOL_MINT)) return null;
  const facts = { isMayhem: false, currentBuyPath: h.currentBuyPath };
  if (data[48] === 0) {
    if (h.venue !== curveKey) return null;
    const quoteLamports = amount(data, 32); // real quote reserves
    return quoteLamports > 0n ? { quoteLamports, priceHistory: h.priceHistory, coinFacts: facts } : null;
  }
  const poolKey = await canonicalPoolAddress(mint);
  if (h.venue !== poolKey) return null;
  const pool = await a.readAccount(poolKey);
  if (!pool || pool.owner !== PUMP_AMM_PROGRAM || pool.data.length < 261 || !tagged(pool.data, POOL)) return null;
  if (pool.data[243] !== 0 || key(pool.data, 43) !== mint || key(pool.data, 75) !== WSOL_MINT) return null;
  const vault = await a.readAccount(key(pool.data, 171));
  if (!vault || vault.owner !== TOKEN_PROGRAM || vault.data.length < 165 ||
    key(vault.data, 0) !== WSOL_MINT || key(vault.data, 32) !== poolKey || vault.data[108] !== 1) return null;
  const quoteLamports = amount(vault.data, 64);
  return quoteLamports > 0n ? { quoteLamports, priceHistory: h.priceHistory, coinFacts: facts } : null;
}

export function hostedPairInputs(directory: string | undefined, rpcUrl: string) {
  const rpc = createSolanaRpc(rpcUrl);
  // Keep the first verified opening inputs stable while the Reading finalizes or the keeper retries.
  const captured = new Map<string, PairInputs>();
  return async (job: PairJob) => {
    if (!directory) return null;
    const previous = captured.get(job.lowId);
    if (previous) return previous;
    const deadline = job.openingPinnedAt + PAIR_INPUT_CAPTURE_SECS;
    if (Math.floor(Date.now() / 1000) > deadline) return null;
    const inputs = await readPairInputs({ dir: directory, job, readAccount: async key => {
      const { value } = await rpc.getAccountInfo(key, { encoding: "base64", commitment: "confirmed" })
        .send({ abortSignal: AbortSignal.timeout(5_000) });
      return value && { owner: value.owner, data: new Uint8Array(Buffer.from(value.data[0], "base64")) };
    } });
    if (Math.floor(Date.now() / 1000) > deadline) return null;
    if (inputs) captured.set(job.lowId, inputs);
    return inputs;
  };
}
