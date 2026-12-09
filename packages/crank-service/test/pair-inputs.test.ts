import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address, getAddressEncoder } from "@solana/kit";
import { expect, it } from "vitest";
import { readPairInputs } from "../src/pair-inputs.ts";
import { curveAddress, PUMP_PROGRAM, SYSTEM_PROGRAM } from "../src/programs.ts";
import type { PairJob } from "../src/streamer-jobs.ts";

it("uses the confirmed canonical curve reserve and rejects unrelated history and Mayhem", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pair-inputs-"));
  try {
    const mint = address("9xQeWvG816bUx9EP3VfnW2tPnvmC1R8yGo4GKBZqLm3A");
    const venue = await curveAddress(mint);
    const pinnedAt = 1_800_000_000;
    const job: PairJob = { kind: "pair", streamId: "test", coin: "COIN", mint, openingPinnedAt: pinnedAt, durationSecs: 3600, lowId: "1", highId: "2", menuBps: 8000 };
    const data = new Uint8Array(115);
    data.set([23, 183, 248, 55, 96, 216, 172, 96]);
    data.set(getAddressEncoder().encode(SYSTEM_PROGRAM), 83);
    new DataView(data.buffer).setBigUint64(32, 12_345n, true);
    const input = { dir, job, readAccount: async (key: string) => key === venue ? { owner: PUMP_PROGRAM, data } : null };
    const points = Array.from({ length: 13 }, (_, i) => [pinnedAt - 3600 + i * 300, 1.25 + i * 0.01]);
    const history = (on: string) => writeFile(join(dir, `${mint}-${pinnedAt}.json`), JSON.stringify({
      mint, pinnedAt, venue: on, currentBuyPath: true, priceHistory: points,
    }));
    expect(await readPairInputs(input)).toBeNull();
    await history(SYSTEM_PROGRAM);
    expect(await readPairInputs(input)).toBeNull();
    await history(venue);
    expect(await readPairInputs(input)).toEqual({
      quoteLamports: 12_345n, priceHistory: points, coinFacts: { isMayhem: false, currentBuyPath: true },
    });
    data[81] = 1;
    expect(await readPairInputs(input)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
