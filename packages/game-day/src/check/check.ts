/**
 * The Check: recomputes a report in the browser with the same maths crate the program uses
 * (`game-day-math`, built to `public/check.wasm`). Nothing here re-implements the median.
 */
export type Sample = { timestamp: number; price: bigint };
export type Claimed = { sampleCount: number; emptySlices: number; thin: boolean; medianPrice: bigint };
export type ReadingEvidence = { address: string; pinnedAt: number; samples: Sample[]; claimed: Claimed };
export type TopUpEvidence = { slot: number; holders: { owner: string; shares: bigint; paid: bigint }[] };
export type Evidence = { readings: ReadingEvidence[]; topUp?: TopUpEvidence };

export type Mismatch = "agrees" | "median" | "sample-count" | "empty-slices" | "thin" | "bad-input";
export type ReportCheck = { ok: true } | { ok: false; why: string };

const CODES: Mismatch[] = ["agrees", "median", "sample-count", "empty-slices", "thin"];

type Exports = {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  check_reading_bytes(ptr: number, len: number): number;
  topup_units(shares: bigint): bigint;
};

export type Checker = {
  checkReading(r: ReadingEvidence): Mismatch;
  topupUnits(sharesUnits: bigint): bigint;
  checkReport(e: Evidence): ReportCheck;
};

export async function loadChecker(wasm: BufferSource): Promise<Checker> {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const x = instance.exports as unknown as Exports;

  const checkReading = (r: ReadingEvidence): Mismatch => {
    const len = 24 + r.samples.length * 16;
    const ptr = x.alloc(len);
    try {
      const v = new DataView(x.memory.buffer, ptr, len);
      v.setBigInt64(0, BigInt(r.pinnedAt), true);
      v.setUint16(8, r.claimed.sampleCount, true);
      v.setUint8(10, r.claimed.emptySlices);
      v.setUint8(11, r.claimed.thin ? 1 : 0);
      v.setBigUint64(12, r.claimed.medianPrice, true);
      v.setUint32(20, r.samples.length, true);
      r.samples.forEach((s, i) => {
        v.setBigInt64(24 + i * 16, BigInt(s.timestamp), true);
        v.setBigUint64(32 + i * 16, s.price, true);
      });
      return CODES[x.check_reading_bytes(ptr, len)] ?? "bad-input";
    } finally {
      x.dealloc(ptr, len);
    }
  };

  const topupUnits = (shares: bigint) => BigInt.asUintN(64, x.topup_units(BigInt.asUintN(64, shares)));

  const checkReport = (e: Evidence): ReportCheck => {
    for (const r of e.readings) {
      const m = checkReading(r);
      if (m !== "agrees") return { ok: false, why: `Reading ${r.address}: ${m === "sample-count" ? "sample count" : m}` };
    }
    for (const h of e.topUp?.holders ?? []) if (h.paid !== topupUnits(h.shares)) return { ok: false, why: `Top-up for ${h.owner}` };
    return { ok: true };
  };

  return { checkReading, topupUnits, checkReport };
}

/** Browser: fetches the module the app serves. */
export const loadCheckerFromApp = async (url = "/check.wasm") => loadChecker(await (await fetch(url)).arrayBuffer());
