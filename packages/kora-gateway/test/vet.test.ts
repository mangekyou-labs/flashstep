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
    // No deadline: Predict has none, so a Trader who comes back after days can still claim.
    expect(await vetTransaction(await w.sign(await w.claim()), { ...ctx, now: 2_000_000_000 + 30 * 86_400 })).toMatchObject({ ok: true, kind: "claim" });
  });
});

import { AccountRole, generateKeyPairSigner, getBase64EncodedWireTransaction, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { claimInstructions, type ClaimTerms, createAtaIdempotentIx, depositLiquidityIx, STREAM_TRADE_COMPUTE_UNITS, redeemPairIx, setComputeUnitLimitIx } from "@flashstep/predict-client";
import { custom, DEMO_MINT, TERMS, transferFrom, traderSigns, world as makeWorld } from "./helpers.ts";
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
    expect(await vetTransaction(wire, w.ctx())).toMatchObject(refused("only swap, claim_winnings and redeem_pair"));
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

describe("redeeming pairs", () => {
  const ENDED = 2_000_000_000; // the fixture market's end
  /** The Trader's balances on the stuck Devnet market of 2026-12-22. */
  const YES = 10_451_584n;
  const NO = 10_057_135n;
  async function vet(over: { amount?: bigint; yes?: bigint; no?: bigint; now?: number; resolved?: boolean; markets?: []; wire?: (w: Awaited<ReturnType<typeof makeWorld>>) => Promise<string> } = {}) {
    const w = await makeWorld();
    const wire = over.wire ? await over.wire(w) : await w.sign(await w.redeem(over.amount ?? NO));
    const vetted = await vetTransaction(wire, {
      ...w.ctx(over.markets ?? [w.stream({ resolved: over.resolved ?? false })]), now: over.now ?? ENDED + 40, tokenBalance: await w.holding(over.yes ?? YES, over.no ?? NO),
    });
    return { w, vetted };
  }
  /** A redemption put together by hand, for the shapes the real builder will not produce. */
  const byHand = async (w: Awaited<ReturnType<typeof makeWorld>>, amount: bigint, change: (accounts: NonNullable<Awaited<ReturnType<typeof redeemPairIx>>["accounts"]>[number][]) => void = () => {}) => {
    const trader = w.trader.address;
    const mints = [await yesMintPda(w.market.address), await noMintPda(w.market.address), DEMO_MINT];
    const ix = await redeemPairIx({ signer: trader, market: w.market.address, collateralMint: DEMO_MINT, amount });
    const accounts = [...ix.accounts!];
    change(accounts);
    return custom({
      payer: w.payer.address, signers: [w.trader],
      ixs: [setComputeUnitLimitIx(200_000), ...await Promise.all(mints.map(mint => createAtaIdempotentIx(w.payer.address, trader, mint))), { ...ix, accounts }],
    });
  };

  it("allows the whole smaller side of an ended, unresolved market, whichever side that is", async () => {
    const { w, vetted } = await vet();
    expect(vetted).toMatchObject({ ok: true, kind: "redeem", trader: w.trader.address, market: w.market.address });
    expect((await vet({ yes: NO, no: YES })).vetted).toMatchObject({ ok: true, kind: "redeem" });
  });

  it("allows it years after the end", async () => {
    expect((await vet({ now: ENDED + 3 * 365 * 86_400 })).vetted).toMatchObject({ ok: true, kind: "redeem" });
  });

  it("refuses a zero amount", async () => {
    expect((await vet({ wire: w => byHand(w, 0n) })).vetted).toMatchObject(refused("at least one"));
  });

  it("refuses one base unit more than the smaller balance", async () => {
    expect((await vet({ amount: NO + 1n })).vetted).toMatchObject(refused("more pairs than the Trader holds"));
    expect((await vet({ amount: NO + 1n, yes: NO, no: YES })).vetted).toMatchObject(refused("more pairs than the Trader holds"));
    expect((await vet({ amount: 1n, no: 0n })).vetted).toMatchObject(refused("more pairs than the Trader holds"));
  });

  it("refuses when the balances cannot be read", async () => {
    const w = await makeWorld();
    const ctx = { ...w.ctx(), now: ENDED + 40, tokenBalance: async () => { throw new Error("RPC down"); } };
    expect(await vetTransaction(await w.sign(await w.redeem(NO)), ctx)).toMatchObject(refused("balances could not be read"));
  });

  it("refuses an unknown market", async () => {
    expect((await vet({ markets: [] })).vetted).toMatchObject(refused("current Stream market"));
  });

  it("allows the hand-built equivalent, and refuses it with any one account changed", async () => {
    expect((await vet({ wire: w => byHand(w, NO) })).vetted).toMatchObject({ ok: true, kind: "redeem" });
    const stranger = (await generateKeyPairSigner()).address;
    for (const i of [2, 3, 4, 5, 6, 7, 8, 9]) { // 0 is the signer and 1 the market, both covered elsewhere
      const { vetted } = await vet({ wire: w => byHand(w, NO, accounts => void (accounts[i] = { ...accounts[i], address: stranger })) });
      expect(vetted, `account ${i}`).toMatchObject(refused("exact transaction"));
    }
  });

  it("refuses before the market ends, and after it resolves, when a claim pays everything", async () => {
    expect((await vet({ now: ENDED - 1 })).vetted).toMatchObject(refused("has not ended"));
    expect((await vet({ resolved: true })).vetted).toMatchObject(refused("resolved"));
  });
});

describe("the rent a claim gives back", () => {
  type World = Awaited<ReturnType<typeof makeWorld>>;
  const vet = async (wire: (w: World) => Promise<string>, terms: ClaimTerms | Error = TERMS, resolved = true) => {
    const w = await makeWorld();
    return vetTransaction(await wire(w), { ...w.ctx([w.stream({ resolved })]), claimTerms: async () => { if (terms instanceof Error) throw terms; return terms; } });
  };
  const byHand = async (w: World, change: (ixs: Awaited<ReturnType<typeof claimInstructions>>) => typeof ixs) => custom({
    payer: w.payer.address, signers: [w.trader],
    ixs: change(await claimInstructions({ signer: w.trader.address, feePayer: w.payer.address, market: w.market.address, collateralMint: DEMO_MINT, computeUnits: STREAM_TRADE_COMPUTE_UNITS, terms: TERMS })),
  });
  const { refundLamports } = TERMS;

  it("is allowed in the exact amount, to the sponsor, after the claim", async () => {
    expect(await vet(w => byHand(w, ixs => ixs))).toMatchObject({ ok: true, kind: "claim" });
  });

  it("is refused in any other amount, and cannot be left out", async () => {
    for (const lamports of [refundLamports - 1n, refundLamports + 1n]) {
      expect(await vet(w => byHand(w, ixs => [...ixs.slice(0, -1), transferFrom(w.trader.address, w.payer.address, lamports)]))).toMatchObject(refused("exact transaction"));
    }
    expect(await vet(w => byHand(w, ixs => ixs.slice(0, -1)))).toMatchObject(refused("exact transaction"));
  });

  it("is refused to anyone else, twice, before the claim, or out of the sponsor", async () => {
    const stranger = (await generateKeyPairSigner()).address;
    expect(await vet(w => byHand(w, ixs => [...ixs.slice(0, -1), transferFrom(w.trader.address, stranger, refundLamports)]))).toMatchObject(refused("exact transaction"));
    expect(await vet(w => byHand(w, ixs => [...ixs, ixs.at(-1)!]))).toMatchObject(refused("exact transaction"));
    expect(await vet(w => byHand(w, ixs => [...ixs.slice(0, -2), ixs.at(-1)!, ixs.at(-2)!]))).toMatchObject(refused("exact transaction"));
    expect(await vet(w => byHand(w, ixs => [...ixs, transferFrom(w.payer.address, w.trader.address, 1n)]))).toMatchObject(refused("exact transaction"));
  });

  it("is refused on a buy, a sell and a pair redemption", async () => {
    const swap = (direction: "UsdcToYes" | "YesToUsdc") => async (w: World) => withTransfer(w, await w.trade(direction));
    const withTransfer = async (w: World, wire: string) => {
      const m = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(Buffer.from(wire, "base64")).messageBytes);
      if (m.version !== 0) throw new Error("expected v0");
      const { numSignerAccounts: signers, numReadonlyNonSignerAccounts: readonly } = m.header;
      const ixs = m.instructions.map(ix => ({
        programAddress: m.staticAccounts[ix.programAddressIndex], data: ix.data,
        accounts: (ix.accountIndices ?? []).map(i => ({ address: m.staticAccounts[i], role: i < signers ? AccountRole.WRITABLE_SIGNER : i < m.staticAccounts.length - readonly ? AccountRole.WRITABLE : AccountRole.READONLY })),
      }));
      const build = (extra: typeof ixs) => custom({ payer: w.payer.address, signers: [w.trader], ixs: [...ixs, ...extra] as never });
      expect(await vetTransaction(await build([]), { ...w.ctx(), ...ended(w) })).toMatchObject({ ok: true }); // only the transfer is wrong
      return build([transferFrom(w.trader.address, w.payer.address, refundLamports) as never]);
    };
    let redeeming = false;
    const ended = (_w: World) => (redeeming ? { now: 2_000_000_040, tokenBalance: async () => 5n } : {});
    expect(await vet(swap("UsdcToYes"), TERMS, false)).toMatchObject(refused("exact transaction"));
    expect(await vet(swap("YesToUsdc"), TERMS, false)).toMatchObject(refused("exact transaction"));
    redeeming = true;
    const w = await makeWorld();
    expect(await vetTransaction(await withTransfer(w, await w.redeem(5n)), { ...w.ctx(), ...ended(w) })).toMatchObject(refused("exact transaction"));
  });

  it("is not asked for when the sponsor paid nothing", async () => {
    const free = { missing: [], refundLamports: 0n };
    expect(await vet(async w => w.sign(await w.claim(free)), free)).toMatchObject({ ok: true, kind: "claim" });
    expect(await vet(async w => w.sign(await w.claim()), free)).toMatchObject(refused("exact transaction"));
  });

  it("refuses a claim that creates an account which already exists, or skips one that does not", async () => {
    const one: ClaimTerms = { missing: ["no"], refundLamports };
    expect(await vet(async w => w.sign(await w.claim(one)), one)).toMatchObject({ ok: true, kind: "claim" });
    expect(await vet(async w => w.sign(await w.claim(one)))).toMatchObject(refused("exact transaction"));
    expect(await vet(async w => w.sign(await w.claim()), one)).toMatchObject(refused("exact transaction"));
  });

  it("says why when there are no terms", async () => {
    expect(await vet(async w => w.sign(await w.claim()), new Error("there is nothing to claim"))).toMatchObject(refused("nothing to claim"));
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
