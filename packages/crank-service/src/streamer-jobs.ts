/** Turns an accepted menu choice into the Crank's work: the Sampler's lookbacks and the keeper's job. Pure apart from the PDA lookup. */
import { forkPdas, LOOKBACK_SECS, marketPda } from "@flashstep/predict-client";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Address } from "@solana/kit";
import type { Role } from "./heartbeat.ts";
import type { MarketKeeper, OpenPairResult } from "./keeper.ts";
import type { ForkLeg, ForkPlan, OpenChoice, StreamRecord } from "./streams.ts";

/** Seconds from the request to the opening Reading's pin: more than Predict's 300 s minimum is met by the window itself. */
export const LEAD_SECS = 120;
/** Mirrored pairs run an hour, inside Above a market cap's 2 hour limit. */
export const PAIR_DURATION_SECS = 3600;

export type UpDownJob = { kind: "updown"; streamId: string; coin: string; mint: string; marketId: string; startPinnedAt: number; windowMin: 5 | 15 };
export type PairJob = { kind: "pair"; streamId: string; coin: string; mint: string; lowId: string; highId: string; openingPinnedAt: number; durationSecs: number; menuBps: 8000 | 5000 };
export type StreamerJob = UpDownJob | PairJob;
/** The Sampler's schedule entry shape. */
export type Lookback = { market: string; mint: string; pinnedAt: number };
/**
 * `synthetic` jobs are the operator's labelled stand-in for a Stream (synthetic.ts): Devnet only, never with `broadcast` or `fork`.
 * `fork` jobs are Streamer-signed (ticket 23): the hosts sample their Readings and never create the markets.
 */
export type PlannedJob = { job: StreamerJob; endPinnedAt: number; lookbacks: Lookback[]; fork?: true; plan?: ForkPlan; broadcast?: Pick<StreamRecord, "streamer" | "platform" | "platformUrl">; synthetic?: true };

/** What the keeper may open for a planned job: nothing for a fork job, whose Streamer signs the opening. */
export const keeperJob = (p: PlannedJob): StreamerJob | null => (p.fork ? null : p.job);

/** The fork path: the same menu and timing, but the Readings are filed under the fork's market addresses and the plan goes to the Streamer to sign. */
export async function planForkJob(a: { now: number; choice: OpenChoice; stream: StreamRecord; ids: { next(): bigint } }): Promise<PlannedJob> {
  const base = await planJob(a);
  const start = a.now + LEAD_SECS;
  const pair = a.choice === "pair-20" || a.choice === "pair-50";
  const lo = pair ? BigInt((base.job as PairJob).lowId) : BigInt((base.job as UpDownJob).marketId);
  const legs: ForkLeg[] = pair
    ? [
        { marketId: String(lo), menu: a.choice === "pair-20" ? "Pair20Low" : "Pair50Low", readingId: String(lo) },
        { marketId: (base.job as PairJob).highId, menu: a.choice === "pair-20" ? "Pair20High" : "Pair50High", readingId: String(lo) },
      ]
    : [{ marketId: String(lo), menu: a.choice === "updown-5" ? "UpDown5" : "UpDown15", readingId: String(lo) }];
  const market = await forkPdas.market(lo);
  return {
    ...base,
    fork: true,
    plan: { streamId: a.stream.id, mint: a.stream.mint, startPinnedAt: start, endPinnedAt: base.endPinnedAt, legs },
    lookbacks: base.lookbacks.map(l => ({ ...l, market })),
  };
}

export async function planJob(a: { now: number; choice: OpenChoice; stream: Pick<StreamRecord, "id" | "mint" | "coin">; ids: { next(): bigint } }): Promise<PlannedJob> {
  const { stream, now } = a;
  const coin = stream.coin ?? `${stream.mint.slice(0, 4)}…`;
  const start = now + LEAD_SECS;
  if (a.choice === "updown-5" || a.choice === "updown-15") {
    const windowMin = a.choice === "updown-5" ? 5 : 15;
    const id = a.ids.next();
    const market = await marketPda(id);
    const endPinnedAt = start + windowMin * 60 + LOOKBACK_SECS;
    return {
      job: { kind: "updown", streamId: stream.id, coin, mint: stream.mint, marketId: String(id), startPinnedAt: start, windowMin },
      endPinnedAt,
      lookbacks: [
        { market, mint: stream.mint, pinnedAt: start },
        { market, mint: stream.mint, pinnedAt: endPinnedAt },
      ],
    };
  }
  const lowId = a.ids.next();
  const highId = a.ids.next();
  const low = await marketPda(lowId);
  const endPinnedAt = start + PAIR_DURATION_SECS + LOOKBACK_SECS;
  return {
    job: { kind: "pair", streamId: stream.id, coin, mint: stream.mint, lowId: String(lowId), highId: String(highId), openingPinnedAt: start, durationSecs: PAIR_DURATION_SECS, menuBps: a.choice === "pair-20" ? 8000 : 5000 },
    endPinnedAt,
    lookbacks: [
      { market: low, mint: stream.mint, pinnedAt: start },
      { market: low, mint: stream.mint, pinnedAt: endPinnedAt },
    ],
  };
}

/* ---------- advancing a pair (the keeper pass for a mirrored pair) ---------- */

export type PairKeeper = Pick<MarketKeeper, "openAbovePair" | "resolveAboveCap" | "marketState" | "resumeTopUp">;

/** What the pair needs to resolve: the thresholds exist nowhere on Predict, so they are kept. */
export type SavedPair =
  | { offered: false; message: string }
  | { offered: true; readingKey: string; endPinnedAt: number; sides: { market: string; thresholdLamports: string }[] };

export type PairStore = { load(lowId: string): Promise<SavedPair | null>; save(lowId: string, p: SavedPair): Promise<void> };
export const memoryPairStore = (): PairStore => {
  const m = new Map<string, SavedPair>();
  return { load: async k => m.get(k) ?? null, save: async (k, v) => void m.set(k, v) };
};

/** One JSON file per pair under `dir`. Share it between hosts (like the top-up store) so a takeover finishes the pair. */
export function filePairStore(dir: string): PairStore {
  const path = (k: string) => join(dir, `pair-${k.replace(/\W/g, "_")}.json`);
  return {
    async load(k) {
      try {
        return JSON.parse(await readFile(path(k), "utf8")) as SavedPair;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async save(k, v) {
      await mkdir(dir, { recursive: true });
      const temporary = `${path(k)}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(v));
      await rename(temporary, path(k));
    },
  };
}

/** Time after the opening pin to capture the venue reserve and opening hour of history. */
export const PAIR_INPUT_CAPTURE_SECS = 30;

export type PairInputs = { quoteLamports: bigint; priceHistory: [number, number][]; coinFacts: { isMayhem: boolean; currentBuyPath: boolean } };

export async function advancePair(
  keeper: PairKeeper,
  role: Role,
  job: PairJob,
  deps: { now(): number; store: PairStore; inputs(job: PairJob): Promise<PairInputs | null>; onNotOffered(message: string): void },
): Promise<void> {
  if (role !== "leader") return;
  let saved = await deps.store.load(job.lowId);
  if (!saved) {
    if (deps.now() < job.openingPinnedAt) return;
    const captureDeadline = job.openingPinnedAt + PAIR_INPUT_CAPTURE_SECS;
    let inputs: PairInputs | null;
    try {
      inputs = await deps.inputs(job);
    } catch (e) {
      if (deps.now() <= captureDeadline) throw e;
      inputs = null;
    }
    if (!inputs) {
      if (deps.now() <= captureDeadline) return;
      const message = "No market data for this coin, so the pair is not offered";
      await deps.store.save(job.lowId, { offered: false, message });
      deps.onNotOffered(message);
      return;
    }
    let r: OpenPairResult;
    try {
      r = await keeper.openAbovePair({
        coin: job.coin,
        marketIds: { low: BigInt(job.lowId), high: BigInt(job.highId) },
        openingPinnedAt: job.openingPinnedAt,
        durationSecs: job.durationSecs,
        menuBps: job.menuBps,
        ...inputs,
      });
    } catch (e) {
      if (/not finalized|no Reading/.test(String(e))) return; // the Sampler is still finalizing: the next pass tries again
      throw e;
    }
    if (!r.offered) {
      saved = { offered: false, message: r.message };
      await deps.store.save(job.lowId, saved);
      deps.onNotOffered(r.message);
      return;
    }
    saved = { offered: true, readingKey: r.readingKey, endPinnedAt: r.endPinnedAt, sides: [r.low, r.high].map(s => ({ market: s.market, thresholdLamports: String(s.thresholdLamports) })) };
    await deps.store.save(job.lowId, saved);
  }
  if (!saved.offered || deps.now() < saved.endPinnedAt) return;
  const failed = [];
  for (const s of saved.sides) {
    try {
      if ((await keeper.marketState(s.market as Address)) === "resolved") {
        await keeper.resumeTopUp(s.market as Address);
        continue;
      }
      await keeper.resolveAboveCap({ market: s.market as Address, readingKey: saved.readingKey as Address, thresholdLamports: BigInt(s.thresholdLamports), endPinnedAt: saved.endPinnedAt });
    } catch (e) {
      if (!/not finalized|no Reading|Cutoff/.test(String(e))) failed.push(e);
    }
  }
  // Kept apart, not joined into one message, so the host can still tell a short Split top-up from other failures.
  if (failed.length) throw new AggregateError(failed, failed.map(String).join("; "));
}
