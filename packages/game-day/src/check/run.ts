import type { ReportSource } from "~/screen-model";
import type { Checker, Evidence, Sample } from "./check";

export type CheckOutcome = { ok: true } | { ok: false; why: string } | { error: string };

/** Rereads each Reading's Samples with `load(address)` and checks the whole report: Readings first, then the top-up. */
export async function runCheck(checker: Checker, r: ReportSource, load: (readingAddress: string) => Promise<Sample[]>): Promise<CheckOutcome> {
  try {
    const evidence: Evidence = {
      readings: await Promise.all(
        r.readings.map(async x => ({
          address: x.address,
          pinnedAt: x.pinnedAt,
          samples: await load(x.address),
          claimed: { sampleCount: x.sampleCount, emptySlices: x.emptySlices, thin: x.thin, medianPrice: x.medianPrice },
        })),
      ),
      topUp: r.topUp,
    };
    return checker.checkReport(evidence);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Fixture mode has no chain: invent Samples that honestly produce each Reading's numbers
 * (every Sample at the median, spread over the slices the Reading says were filled).
 */
export const fixtureSamples = (r: ReportSource) => async (address: string): Promise<Sample[]> => {
  const x = r.readings.find(y => y.address === address);
  if (!x) throw new Error("unknown Reading");
  const filled = Math.max(1, 6 - x.emptySlices);
  return Array.from({ length: x.sampleCount }, (_, i) => ({ timestamp: x.pinnedAt - 30 + (i % filled) * 5 + (i % 5 === 0 ? 0 : 1), price: x.medianPrice }));
};
