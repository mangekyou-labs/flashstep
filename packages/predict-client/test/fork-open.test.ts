import { createHash } from "node:crypto";
import { AccountRole, address, generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { advanceRentIx, discriminator, FORK_MENU, forkPdas, openInstructions, openMarketIx } from "../src/index.ts";

const sha = (n: string) => Array.from(createHash("sha256").update(`global:${n}`).digest().subarray(0, 8));
const signer = (r: AccountRole) => r === AccountRole.WRITABLE_SIGNER || r === AccountRole.READONLY_SIGNER;

describe("fork opening instructions", () => {
  it("uses Anchor discriminators", async () => {
    expect(Array.from(await discriminator("open_market"))).toEqual(sha("open_market"));
    expect(Array.from(await discriminator("advance_rent"))).toEqual(sha("advance_rent"));
  });

  it("matches the program's account list: only the Streamer signs", async () => {
    const [s, mint, usdc, reading] = await Promise.all([1, 2, 3, 4].map(async () => (await generateKeyPairSigner()).address));
    const ix = await openMarketIx({ streamer: s, mint, collateralMint: usdc, startReading: reading, marketId: 7n, name: "Up?", menu: "UpDown5", readingId: 7n, startPinnedAt: 1_800_000_000, thresholdLamports: 0n, initialPriceBps: 0 });
    expect(ix.accounts!.length).toBe(19);
    expect(ix.accounts!.filter(a => signer(a.role)).map(a => a.address)).toEqual([s]);
    // Borsh: 8 disc + u64 + (u32 + 3 bytes) + u8 menu + u64 + i64 + u64 + u16
    expect(ix.data!.length).toBe(8 + 8 + 4 + 3 + 1 + 8 + 8 + 8 + 2);
    expect(ix.data![8 + 8 + 4 + 3]).toBe(FORK_MENU.indexOf("UpDown5"));
    expect(ix.accounts![1].address).toBe(await forkPdas.streamer(s));
    const adv = await advanceRentIx({ streamer: s, mint, legs: 2 });
    expect(adv.accounts!.length).toBe(5);
    expect(adv.data![8]).toBe(2);
  });

  it("a pair is the advance for two legs, then Low then High", async () => {
    const [s, mint, usdc, reading] = await Promise.all([1, 2, 3, 4].map(async () => (await generateKeyPairSigner()).address));
    const base = { streamer: s, mint, collateralMint: usdc, startReading: reading, name: "Above?", startPinnedAt: 1_800_000_000, thresholdLamports: 8n, initialPriceBps: 4000 };
    const ixs = await openInstructions([
      { ...base, marketId: 10n, readingId: 10n, menu: "Pair20Low" },
      { ...base, marketId: 11n, readingId: 10n, menu: "Pair20High" },
    ]);
    expect(ixs.length).toBe(3);
    expect(ixs[0].data![8]).toBe(2);
    expect(address(ixs[1].accounts![6].address)).toBe(await forkPdas.market(10n));
    expect(address(ixs[2].accounts![6].address)).toBe(await forkPdas.market(11n));
  });
});
