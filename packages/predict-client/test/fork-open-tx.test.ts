import { address, generateKeyPairSigner, getTransactionDecoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { buildOpenTransaction, forkLookupTableAddresses, MAX_TX_BYTES, readingAddress, type OpenMarketParams } from "../src/index.ts";

const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n };

async function params() {
  const [streamer, mint, usdc, kora] = await Promise.all([1, 2, 3, 4].map(() => generateKeyPairSigner()));
  const reading = await readingAddress(address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh"), mint.address, 1_800_000_000);
  const base: Omit<OpenMarketParams, "marketId" | "readingId" | "menu"> = { streamer: streamer.address, mint: mint.address, collateralMint: usdc.address, startReading: reading, name: "Above?", startPinnedAt: 1_800_000_000, thresholdLamports: 8n, initialPriceBps: 4000 };
  return { base, kora: kora.address, streamer: streamer.address };
}

describe("the transaction the console builds", () => {
  it("is v0, Kora pays the fee and only the Streamer must sign besides", async () => {
    const { base, kora, streamer } = await params();
    const t = await buildOpenTransaction({ feePayer: kora, blockhash: BLOCKHASH, legs: [{ ...base, thresholdLamports: 0n, initialPriceBps: 0, marketId: 1n, readingId: 1n, menu: "UpDown5" }] });
    const tx = getTransactionDecoder().decode(Buffer.from(t.unsignedWire, "base64"));
    expect(Object.keys(tx.signatures)).toEqual([kora, streamer]);
    expect(Object.values(tx.signatures).every(s => s === null)).toBe(true);
    expect(t.messageBytes[0]).toBe(0x80); // version 0 prefix
  });

  it("refuses a pair that is too big without a lookup table, and fits one with it", async () => {
    const { base, kora } = await params();
    const legs: OpenMarketParams[] = [
      { ...base, marketId: 10n, readingId: 10n, menu: "Pair20Low" },
      { ...base, marketId: 11n, readingId: 10n, menu: "Pair20High", thresholdLamports: 12n, initialPriceBps: 6000 },
    ];
    await expect(buildOpenTransaction({ feePayer: kora, blockhash: BLOCKHASH, legs })).rejects.toThrow(/lookup table/);
    const lut = { address: (await generateKeyPairSigner()).address, addresses: await forkLookupTableAddresses(base.collateralMint) };
    const t = await buildOpenTransaction({
      feePayer: kora,
      blockhash: BLOCKHASH,
      lookupTable: lut,
      legs,
    });
    expect(t.size).toBeLessThanOrEqual(MAX_TX_BYTES);
  });
});
