/** Sample progress: Reading accounts on chain, through a subscription, into the Stream card. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi, NOW, sceneSnapshot, type ReadingProgress } from "~/screen-model";
import { progressFromLog } from "./progress";
import { watchReadingProgress, type AccountUpdates } from "./watch";

/** Bytes of a SampleLog account: 8 disc, 32 reading key, u32 count, then (slot u64, ts i64, price u64) each. */
function logBytes(samples: { slot: number; ts: number; price: number }[]): Uint8Array {
  const b = new Uint8Array(8 + 32 + 4 + samples.length * 24 + 1);
  const v = new DataView(b.buffer);
  v.setUint32(40, samples.length, true);
  samples.forEach((s, i) => {
    v.setBigUint64(44 + i * 24, BigInt(s.slot), true);
    v.setBigInt64(52 + i * 24, BigInt(s.ts), true);
    v.setBigUint64(60 + i * 24, BigInt(s.price), true);
  });
  return b;
}

const T = 1_000;
/** Samples at 0.4 s spacing from T-30 for `n` of them, timestamps floored to whole seconds. */
const run = (n: number, from = T - 30) =>
  Array.from({ length: n }, (_, i) => ({ slot: 100 + i, ts: from + Math.floor((i * 4) / 10), price: 7 }));

describe("progressFromLog", () => {
  it("counts Samples inside the lookback and the 5 s slices that have one", () => {
    // 41 Samples cover seconds 0..16 of the lookback: slices 0..3 (0-5, 5-10, 10-15, 15-20) are filled
    expect(progressFromLog(logBytes(run(41)), T)).toEqual({ samples: 41, needed: 20, slices: { filled: 4, total: 6 } });
  });
  it("ignores Samples outside [T-30, T]", () => {
    const log = [...run(5), { slot: 900, ts: T - 31, price: 1 }, { slot: 901, ts: T + 1, price: 1 }];
    expect(progressFromLog(logBytes(log), T).samples).toBe(5);
  });
  it("counts a Sample at exactly T in the last slice", () => {
    expect(progressFromLog(logBytes([{ slot: 1, ts: T, price: 1 }]), T)).toEqual({ samples: 1, needed: 20, slices: { filled: 1, total: 6 } });
  });
  it("refuses a log shorter than its own count", () => {
    const b = logBytes(run(3)).slice(0, 60);
    expect(() => progressFromLog(b, T)).toThrow(/shorter/);
  });
});

describe("the Stream card's Sample progress", () => {
  const card = (readings: Record<string, ReadingProgress>) => {
    const snap = { ...sceneSnapshot("live"), readings };
    const v = buildScreen(snap, initialUi({ tab: "streams", streamId: "pnut2" }));
    if (v.kind !== "screen") throw new Error("blocked");
    return v.streams.stream!.markets.find(m => m.id === "pnut2-cap")!;
  };
  it('reads "Samples 41 / ≥20 · slices 5/6" while the closing lookback runs', () => {
    expect(card({ "pnut2-cap": { samples: 41, needed: 20, slices: { filled: 5, total: 6 } } }).sampleLine).toBe("Samples 41 / ≥20 · slices 5/6");
  });
  it("has no line when no progress is known, or once the market has a result", () => {
    expect(card({}).sampleLine).toBeNull();
    expect(card({ "pnut2-thin": { samples: 1, needed: 20 } }).sampleLine).toBeNull();
    const settled = buildScreen(sceneSnapshot("live"), initialUi({ tab: "streams", streamId: "pnut2" }));
    if (settled.kind !== "screen") throw new Error("blocked");
    expect(settled.streams.stream!.markets.find(m => m.id === "pnut2-thin")!.sampleLine).toBeNull();
  });
  it("says only the Sample count when slices are not known", () => {
    expect(card({ "pnut2-cap": { samples: 3, needed: 20 } }).sampleLine).toBe("Samples 3 / ≥20");
  });
  void NOW;
});

/** An account subscription the test pushes into by hand. */
function fakeUpdates() {
  let push!: (d: Uint8Array) => void;
  let closed = false;
  const updates: AccountUpdates = {
    subscribe(_account, onData, _signal) {
      push = onData;
      return () => void (closed = true);
    },
  };
  return { updates, push: (d: Uint8Array) => push(d), isClosed: () => closed };
}

describe("watchReadingProgress", () => {
  it("turns every account notification into one progress update, with no polling in between", () => {
    const f = fakeUpdates();
    const seen: ReadingProgress[] = [];
    const stop = watchReadingProgress({ updates: f.updates, log: "LogAccount" as never, pinnedAt: T, onProgress: p => seen.push(p) });
    f.push(logBytes(run(1)));
    f.push(logBytes(run(2)));
    f.push(logBytes(run(3)));
    expect(seen.map(p => p.samples)).toEqual([1, 2, 3]);
    stop();
    expect(f.isClosed()).toBe(true);
  });

  it("lands in the screen model in the same step as the notification", () => {
    const f = fakeUpdates();
    let readings: Record<string, ReadingProgress> = {};
    watchReadingProgress({ updates: f.updates, log: "LogAccount" as never, pinnedAt: T, onProgress: p => (readings = { "pnut2-cap": p }) });
    const line = () => {
      const v = buildScreen({ ...sceneSnapshot("live"), readings }, initialUi({ tab: "streams", streamId: "pnut2" }));
      if (v.kind !== "screen") throw new Error("blocked");
      return v.streams.stream!.markets.find(m => m.id === "pnut2-cap")!.sampleLine;
    };
    expect(line()).toBeNull();
    f.push(logBytes(run(8)));
    expect(line()).toBe("Samples 8 / ≥20 · slices 1/6");
    f.push(logBytes(run(41)));
    expect(line()).toBe("Samples 41 / ≥20 · slices 4/6");
  });

  it("drops a malformed account instead of showing wrong progress", () => {
    const f = fakeUpdates();
    const seen: ReadingProgress[] = [];
    watchReadingProgress({ updates: f.updates, log: "L" as never, pinnedAt: T, onProgress: p => seen.push(p), onError: () => {} });
    f.push(new Uint8Array(3));
    expect(seen).toEqual([]);
  });
});
