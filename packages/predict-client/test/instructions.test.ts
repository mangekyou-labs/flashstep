import { readFileSync } from "node:fs";
import { type Address, address, AccountRole, type Instruction, generateKeyPairSigner, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  claimWinningsIx, depositLiquidityIx, initializeMarketIx, JITO_DONT_FRONT, marketPda, noMintPda, PREDICT_PROGRAM, redeemPairIx, resolveMarketIx, swapIx, tokenAta, vaultPda, yesMintPda,
} from "../src/index.ts";

const IDL = JSON.parse(readFileSync(new URL("../idl/pm_amm.json", import.meta.url), "utf8"));
const spec = (n: string) => IDL.instructions.find((i: { name: string }) => i.name === n);
const isSigner = (r: AccountRole) => r === AccountRole.READONLY_SIGNER || r === AccountRole.WRITABLE_SIGNER;
const isWritable = (r: AccountRole) => r === AccountRole.WRITABLE || r === AccountRole.WRITABLE_SIGNER;
const MINT = address("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

async function two() {
  return [(await generateKeyPairSigner()).address, (await generateKeyPairSigner()).address] as [Address, Address];
}

/** Each builder's accounts must line up with the deployed program's IDL: count, order of signers and writables. */
function expectShape(ix: Instruction, name: string, extra = 0) {
  const s = spec(name);
  expect(ix.programAddress).toBe(PREDICT_PROGRAM);
  expect(Array.from(ix.data!.subarray(0, 8))).toEqual(s.discriminator);
  expect(ix.accounts!.length).toBe(s.accounts.length + extra);
  s.accounts.forEach((a: { signer?: boolean; writable?: boolean }, i: number) => {
    expect(isSigner(ix.accounts![i].role), `${name} account ${i} signer`).toBe(!!a.signer);
    expect(isWritable(ix.accounts![i].role), `${name} account ${i} writable`).toBe(!!a.writable);
  });
}

describe("Predict instruction builders match the deployed IDL", () => {
  it("initialize_market", async () => {
    const [authority] = await two();
    const ix = await initializeMarketIx({ authority, marketId: 7n, endTs: 1_800_000_300, name: "$BONK Up in 5 min", initialPriceBps: 5000, collateralMint: MINT });
    expectShape(ix, "initialize_market");
    // u64 id, i64 end_ts, string (u32 length + bytes), u16 price
    const d = new DataView(ix.data!.buffer, ix.data!.byteOffset);
    expect(d.getBigUint64(8, true)).toBe(7n);
    expect(d.getBigInt64(16, true)).toBe(1_800_000_300n);
    expect(d.getUint32(24, true)).toBe(17);
    expect(d.getUint16(28 + 17, true)).toBe(5000);
    expect(ix.accounts![1].address).toBe(await marketPda(7n));
  });

  it("deposit_liquidity, resolve_market and claim_winnings", async () => {
    const [signer, market] = await two();
    const dep = await depositLiquidityIx({ signer, market, amount: 50_000_000n, collateralMint: MINT });
    expectShape(dep, "deposit_liquidity");
    expect(new DataView(dep.data!.buffer, dep.data!.byteOffset).getBigUint64(8, true)).toBe(50_000_000n);
    const yes = await resolveMarketIx({ signer, market, side: "Yes" });
    const no = await resolveMarketIx({ signer, market, side: "No" });
    expectShape(yes, "resolve_market");
    expect([yes.data![8], no.data![8]]).toEqual([0, 1]); // Side::Yes, Side::No
    expectShape(await claimWinningsIx({ signer, market, collateralMint: MINT }), "claim_winnings");
  });

  it("redeem_pair carries the amount, and lines up with the IDL account by account", async () => {
    const [signer, market] = await two();
    const ix = await redeemPairIx({ signer, market, amount: 10_057_135n, collateralMint: MINT });
    expectShape(ix, "redeem_pair");
    expect(ix.data!.length).toBe(16);
    expect(new DataView(ix.data!.buffer, ix.data!.byteOffset).getBigUint64(8, true)).toBe(10_057_135n);
    const [yes, no] = [await yesMintPda(market), await noMintPda(market)];
    const expected: Record<string, Address> = {
      signer, market, collateral_mint: MINT, yes_mint: yes, no_mint: no, vault: await vaultPda(market),
      user_yes: await tokenAta(signer, yes), user_no: await tokenAta(signer, no), user_collateral: await tokenAta(signer, MINT),
      token_program: address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
    };
    expect(ix.accounts!.map(a => a.address)).toEqual(spec("redeem_pair").accounts.map((a: { name: string }) => expected[a.name]));
  });

  it("swap carries direction, amount and min_output, and ends with the jitodontfront account", async () => {
    const [signer, market] = await two();
    const [creator] = await two();
    const ix = await swapIx({ signer, market, direction: "UsdcToYes", amountIn: 5_000_000n, minOutput: 9_800_000n, creator, collateralMint: MINT });
    expectShape(ix, "swap", 1);
    const d = new DataView(ix.data!.buffer, ix.data!.byteOffset);
    expect(ix.data![8]).toBe(0);
    expect(d.getBigUint64(9, true)).toBe(5_000_000n);
    expect(d.getBigUint64(17, true)).toBe(9_800_000n);
    const last = ix.accounts![ix.accounts!.length - 1];
    expect(last).toEqual({ address: JITO_DONT_FRONT, role: AccountRole.READONLY });
    expect(JITO_DONT_FRONT.startsWith("jitodontfront")).toBe(true);
    expect((await swapIx({ signer, market, direction: "NoToUsdc", amountIn: 1n, minOutput: 1n, creator, collateralMint: MINT })).data![8]).toBe(3);
  });

  it("a swap by the creator passes no creator account (Predict's optional-account rule)", async () => {
    const [signer, market] = await two();
    const ix = await swapIx({ signer, market, direction: "UsdcToNo", amountIn: 1n, minOutput: 1n, creator: signer, collateralMint: MINT });
    const idx = spec("swap").accounts.findIndex((a: { name: string }) => a.name === "creator_usdc");
    expect(ix.accounts![idx].address).toBe(PREDICT_PROGRAM); // Anchor's None is the program id
  });

  it("derives associated token accounts for the Token program", async () => {
    const [owner] = await two();
    const a = await tokenAta(owner, MINT);
    expect(getAddressEncoder().encode(a).length).toBe(32);
    expect(await tokenAta(owner, MINT)).toBe(a);
  });
});
