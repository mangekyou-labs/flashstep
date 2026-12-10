import { describe, expect, it } from "vitest";
import { vetTransaction } from "../src/vet.ts";
import { noMintPda, tokenAta, yesMintPda } from "@flashstep/predict-client";
import { world } from "./helpers.ts";

describe("vetting a transaction Kora is asked to sign", () => {
  it("allows a buy built by the real trade builder", async () => {
    const w = await world();
    const vetted = await vetTransaction(await w.sign(await w.trade("UsdcToYes")), w.ctx());
    expect(vetted).toMatchObject({ ok: true, kind: "buy", trader: w.trader.address, market: w.market.address });
  });

  it("reports the three Trader token accounts the sponsor might pay to create", async () => {
    const w = await world();
    const vetted = await vetTransaction(await w.sign(await w.trade("UsdcToYes")), w.ctx());
    if (!vetted.ok || vetted.kind === "memo") throw new Error("expected a Predict transaction");
    const expected = await Promise.all([yesMintPda(w.market.address), noMintPda(w.market.address), DEMO_MINT].map(async m => tokenAta(w.trader.address, await m)));
    expect(vetted.atas).toEqual(expected);
  });

  it("allows a sell built by the real trade builder", async () => {
    const w = await world();
    expect(await vetTransaction(await w.sign(await w.trade("NoToUsdc")), w.ctx())).toMatchObject({ ok: true, kind: "sell" });
  });

  it("allows a claim on a resolved market", async () => {
    const w = await world();
    const ctx = w.ctx([w.stream({ resolved: true })]);
    expect(await vetTransaction(await w.sign(await w.claim()), ctx)).toMatchObject({ ok: true, kind: "claim" });
  });
});

import { AccountRole, generateKeyPairSigner, getBase64EncodedWireTransaction, getTransactionDecoder } from "@solana/kit";
import { createAtaIdempotentIx, depositLiquidityIx, setComputeUnitLimitIx } from "@flashstep/predict-client";
import { custom, DEMO_MINT, transferFrom, traderSigns, world as makeWorld } from "./helpers.ts";
import { MEMO_PROGRAM, PRIVY_CHECK_MEMO } from "../src/vet.ts";

const refused = (reason: string) => ({ ok: false, reason: expect.stringContaining(reason) });

describe("what the gateway refuses", () => {
  it("refuses garbage", async () => {
    const w = await makeWorld();
    expect(await vetTransaction("not a transaction", w.ctx())).toMatchObject({ ok: false });
  });

  it("refuses a different fee payer than the pinned one", async () => {
    const w = await makeWorld();
    const other = await generateKeyPairSigner();
    const wire = await w.sign(await w.trade("UsdcToYes", { feePayer: other.address }));
    expect(await vetTransaction(wire, w.ctx())).toMatchObject(refused("fee payer"));
  });

  it("refuses a transaction the Trader has not signed", async () => {
    const w = await makeWorld();
    expect(await vetTransaction(await w.trade(), w.ctx())).toMatchObject(refused("signature"));
  });

  it("refuses a transaction altered after the Trader signed it", async () => {
    const w = await makeWorld();
    const signed = getTransactionDecoder().decode(Buffer.from(await w.sign(await w.trade("UsdcToYes", { amountIn: 5_000_000n })), "base64"));
    const other = getTransactionDecoder().decode(Buffer.from(await w.trade("UsdcToYes", { amountIn: 9_000_000n }), "base64"));
    const forged = getBase64EncodedWireTransaction({ ...other, signatures: { ...other.signatures, [w.trader.address]: signed.signatures[w.trader.address] } });
    expect(await vetTransaction(forged, w.ctx())).toMatchObject(refused("signature"));
  });

  it("refuses a transaction with a third signer", async () => {
    const w = await makeWorld();
    const third = await generateKeyPairSigner();
    const extra = await custom({
      payer: w.payer.address, signers: [w.trader],
      ixs: [{ programAddress: MEMO_PROGRAM, accounts: [{ address: w.trader.address, role: AccountRole.READONLY_SIGNER }, { address: third.address, role: AccountRole.READONLY_SIGNER }], data: new Uint8Array() }],
    });
    expect(await vetTransaction(extra, { ...w.ctx(), allowMemo: true })).toMatchObject(refused("exactly two signers"));
  });

  it("refuses a legacy transaction", async () => {
    const w = await makeWorld();
    const wire = await custom({ payer: w.payer.address, version: "legacy", signers: [w.trader], ixs: [setComputeUnitLimitIx(1)] });
    expect(await vetTransaction(wire, w.ctx())).toMatchObject({ ok: false });
  });

  it("refuses a transaction the sponsor key has already signed", async () => {
    const w = await makeWorld();
    const wire = await w.sign(await w.sign(await w.trade()), w.payer);
    expect(await vetTransaction(wire, w.ctx())).toMatchObject(refused("must not be signed by the sponsor"));
  });

  it("refuses a market that is not a current Stream market", async () => {
    const w = await makeWorld();
    expect(await vetTransaction(await w.sign(await w.trade()), w.ctx([]))).toMatchObject(refused("current Stream market"));
  });

  it("refuses a market in another collateral", async () => {
    const w = await makeWorld();
    const other = (await generateKeyPairSigner()).address;
    expect(await vetTransaction(await w.sign(await w.trade()), w.ctx([w.stream({ collateralMint: other })]))).toMatchObject(refused("current Stream market"));
  });

  it("refuses a swap whose creator account is not the market authority", async () => {
    const w = await makeWorld();
    const wire = await w.sign(await w.trade());
    expect(await vetTransaction(wire, w.ctx([w.stream({ authority: (await generateKeyPairSigner()).address })]))).toMatchObject(refused("exact transaction"));
  });

  it("refuses to buy or sell a resolved or ended market, and to claim an unresolved one", async () => {
    const w = await makeWorld();
    const buy = await w.sign(await w.trade());
    expect(await vetTransaction(buy, w.ctx([w.stream({ resolved: true })]))).toMatchObject(refused("no longer takes trades"));
    expect(await vetTransaction(buy, { ...w.ctx(), now: 2_000_000_001 })).toMatchObject(refused("no longer takes trades"));
    expect(await vetTransaction(await w.sign(await w.claim()), w.ctx())).toMatchObject(refused("not resolved"));
  });

  it("refuses a compute unit limit above the bound", async () => {
    const w = await makeWorld();
    expect(await vetTransaction(await w.sign(await w.trade()), { ...w.ctx(), maxComputeUnits: 1_000_000 })).toMatchObject(refused("compute unit limit"));
  });

  it("refuses an extra instruction, such as a transfer out of the sponsor", async () => {
    const w = await makeWorld();
    const steal = await custom({ payer: w.payer.address, signers: [w.trader], ixs: [setComputeUnitLimitIx(200_000), traderSigns(w.trader.address), transferFrom(w.payer.address, w.trader.address, 1_000n)] });
    expect(await vetTransaction(steal, w.ctx())).toMatchObject({ ok: false });
  });

  it("refuses a token account created for someone else at the sponsor's expense", async () => {
    const w = await makeWorld();
    const victim = (await generateKeyPairSigner()).address;
    const wire = await custom({
      payer: w.payer.address, signers: [w.trader],
      ixs: [setComputeUnitLimitIx(200_000), traderSigns(w.trader.address), await createAtaIdempotentIx(w.payer.address, victim, DEMO_MINT)],
    });
    expect(await vetTransaction(wire, w.ctx())).toMatchObject({ ok: false });
  });

  it("refuses another Predict instruction", async () => {
    const w = await makeWorld();
    const wire = await custom({
      payer: w.payer.address, signers: [w.trader],
      ixs: [setComputeUnitLimitIx(200_000), await createAtaIdempotentIx(w.payer.address, w.trader.address, DEMO_MINT), await createAtaIdempotentIx(w.payer.address, w.trader.address, DEMO_MINT), await createAtaIdempotentIx(w.payer.address, w.trader.address, DEMO_MINT),
        await depositLiquidityIx({ signer: w.trader.address, market: w.market.address, amount: 1n, collateralMint: DEMO_MINT })],
    });
    expect(await vetTransaction(wire, w.ctx())).toMatchObject(refused("only swap and claim_winnings"));
  });

  it("refuses a transaction that uses a lookup table", async () => {
    const w = await makeWorld();
    const { compressTransactionMessageUsingAddressLookupTables } = await import("@solana/kit");
    const lut = (await generateKeyPairSigner()).address;
    const readonly = (await generateKeyPairSigner()).address;
    const wire = await custom({
      payer: w.payer.address, signers: [w.trader], ixs: [setComputeUnitLimitIx(1), traderSigns(w.trader.address), { programAddress: MEMO_PROGRAM, accounts: [{ address: readonly, role: AccountRole.READONLY }], data: new Uint8Array() }],
      transform: m => compressTransactionMessageUsingAddressLookupTables(m, { [lut]: [readonly] }),
    });
    expect(await vetTransaction(wire, w.ctx())).toMatchObject(refused("lookup tables"));
  });
});

describe("the Privy check memo", () => {
  const memo = (w: Awaited<ReturnType<typeof makeWorld>>, text: string) => custom({
    payer: w.payer.address, signers: [w.trader],
    ixs: [{ programAddress: MEMO_PROGRAM, accounts: [{ address: w.trader.address, role: AccountRole.READONLY_SIGNER }], data: new TextEncoder().encode(text) }],
  });

  it("is refused by default", async () => {
    const w = await makeWorld();
    expect(await vetTransaction(await memo(w, PRIVY_CHECK_MEMO), w.ctx())).toMatchObject(refused("memo"));
  });

  it("allows exactly the check memo when switched on, and nothing else", async () => {
    const w = await makeWorld();
    const ctx = { ...w.ctx(), allowMemo: true };
    expect(await vetTransaction(await memo(w, PRIVY_CHECK_MEMO), ctx)).toMatchObject({ ok: true, kind: "memo" });
    expect(await vetTransaction(await memo(w, "hello"), ctx)).toMatchObject({ ok: false });
  });
});
