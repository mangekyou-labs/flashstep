/**
 * The console-built opening transactions, signed with fixed test keys, are saved to `fixtures/fork-open.json`.
 * The Rust LiteSVM test (`packages/solana/programs/predict_fork/tests/console_tx.rs`) runs them against the real
 * program, so a change to the builder that the program would reject fails there. `UPDATE_FIXTURE=1 yarn test` rewrites it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { address, createKeyPairSignerFromPrivateKeyBytes, getBase64EncodedWireTransaction, getTransactionDecoder, partiallySignTransaction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { buildOpenTransaction, forkLookupTableAddresses, readingAddress, type OpenMarketParams } from "../src/index.ts";

const PATH = new URL("./fixtures/fork-open.json", import.meta.url);
const READINGS = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n };
const START = 1_800_000_000;
const CAP = 1_000_000_000_000n;
const seed = (n: number) => new Uint8Array(32).fill(n);

async function build() {
  const [streamer, kora, mint, usdc, lut] = await Promise.all([1, 2, 3, 4, 5].map(n => createKeyPairSignerFromPrivateKeyBytes(seed(n))));
  const sign = async (wire: string) => {
    const tx = getTransactionDecoder().decode(Buffer.from(wire, "base64"));
    return getBase64EncodedWireTransaction(await partiallySignTransaction([streamer.keyPair, kora.keyPair], tx));
  };
  const base = { streamer: streamer.address, mint: mint.address, collateralMint: usdc.address, startPinnedAt: START };
  const m = async (id: bigint) => (await import("../src/index.ts")).forkPdas.market(id);
  const updownReading = await readingAddress(READINGS, await m(1n), START);
  const pairReading = await readingAddress(READINGS, await m(10n), START);
  const updownLegs: OpenMarketParams[] = [{ ...base, startReading: updownReading, name: "Up in 5 minutes?", marketId: 1n, readingId: 1n, menu: "UpDown5", thresholdLamports: 0n, initialPriceBps: 0 }];
  const pairLegs: OpenMarketParams[] = [
    { ...base, startReading: pairReading, name: "Below -20%", marketId: 10n, readingId: 10n, menu: "Pair20Low", thresholdLamports: (CAP * 8n) / 10n, initialPriceBps: 4000 },
    { ...base, startReading: pairReading, name: "Above +20%", marketId: 11n, readingId: 10n, menu: "Pair20High", thresholdLamports: (CAP * 12n) / 10n, initialPriceBps: 6000 },
  ];
  const lookupTable = { address: lut.address, addresses: await forkLookupTableAddresses(usdc.address) };
  const u = await buildOpenTransaction({ legs: updownLegs, feePayer: kora.address, blockhash: BLOCKHASH });
  const p = await buildOpenTransaction({ legs: pairLegs, feePayer: kora.address, blockhash: BLOCKHASH, lookupTable });
  return {
    streamerSeed: 1, koraSeed: 2, mint: mint.address, collateralMint: usdc.address, startPinnedAt: START, cap: CAP.toString(),
    updown: { marketId: 1, reading: updownReading, wire: await sign(u.unsignedWire) },
    pair: { low: 10, high: 11, reading: pairReading, wire: await sign(p.unsignedWire), lookupTable },
  };
}

describe("console-built opening transactions", () => {
  it("match the fixture the LiteSVM test runs against the program", async () => {
    const f = await build();
    if (process.env.UPDATE_FIXTURE) writeFileSync(PATH, JSON.stringify(f, null, 2) + "\n");
    expect(f).toEqual(JSON.parse(readFileSync(PATH, "utf8")));
  });
});
