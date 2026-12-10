import { generateKeyPairSigner, getTransactionDecoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { openNow, type OpenNowDeps } from "./open-now";

const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n };
const START = 1_800_000_000;

async function setup(over: { terms?: null; now?: number; legs2?: boolean } = {}) {
  const [streamer, kora, mint, usdc] = await Promise.all([1, 2, 3, 4].map(() => generateKeyPairSigner()));
  const submitted: { wallet: string; transaction: string }[] = [];
  const plan = { streamId: "s", mint: mint.address, startPinnedAt: START, endPinnedAt: START + 330, legs: [{ marketId: "7", menu: "UpDown5" as const, readingId: "7" }] };
  const deps: OpenNowDeps = {
    client: {
      plans: async () => ({ plans: [{ plan, terms: over.terms === null ? null : [{ marketId: "7", thresholdLamports: "0", initialPriceBps: 0 }], ...(over.terms === null ? { reason: "Above a market cap is not offered for this coin right now." } : {}) }], feePayer: kora.address, lookupTable: null }),
      submitOpening: async (wallet, transaction) => (submitted.push({ wallet, transaction }), { signature: "SIG" }),
    },
    wallet: { address: streamer.address, signTransaction: async tx => tx },
    collateralMint: usdc.address,
    readingsProgram: "4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh",
    coin: "$BONKER",
    getBlockhash: async () => BLOCKHASH,
    now: () => over.now ?? START + 60,
  };
  return { deps, submitted, streamer, kora };
}

describe("Open now", () => {
  it("builds the opening, has the wallet sign it and submits it for Kora", async () => {
    const s = await setup();
    expect(await openNow(s.deps, "s")).toEqual({ signature: "SIG" });
    const tx = getTransactionDecoder().decode(Buffer.from(s.submitted[0].transaction, "base64"));
    expect(Object.keys(tx.signatures)).toEqual([s.kora.address, s.streamer.address]);
    expect(s.submitted[0].wallet).toBe(s.streamer.address);
  });

  it("waits while the opening Reading is still being read", async () => {
    const s = await setup({ now: START + 5 });
    expect(await openNow(s.deps, "s")).toMatchObject({ waiting: expect.stringContaining("Try again") });
    expect(s.submitted).toEqual([]);
  });

  it("shows the Crank's reason when a market is not offered, and signs nothing", async () => {
    const s = await setup({ terms: null });
    expect(await openNow(s.deps, "s")).toEqual({ refused: "Above a market cap is not offered for this coin right now." });
    expect(s.submitted).toEqual([]);
  });
});
