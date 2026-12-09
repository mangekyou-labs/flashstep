import { blockhash, generateKeyPairSigner, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { expect, it } from "vitest";
import { buildForkTradeTransaction, forkPdas, tokenAta } from "../src/index.ts";

async function setup() {
  const [trader, collateral, payer, payment] = await Promise.all(Array.from({ length: 4 }, () => generateKeyPairSigner()));
  return {
    trader: trader.address,
    collateralMint: collateral.address,
    marketId: 7n,
    kora: { feePayer: payer.address, paymentWallet: payment.address, fee: 10_000n },
    blockhash: { blockhash: blockhash("EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k"), lastValidBlockHeight: 100n },
  };
}

function decode(wire: string) {
  const tx = getTransactionDecoder().decode(Buffer.from(wire, "base64"));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (msg.version !== 0) throw new Error("Expected a v0 transaction.");
  return {
    signatures: tx.signatures,
    instructions: msg.instructions.map(ix => ({
      keys: ix.accountIndices?.map(index => msg.staticAccounts[index]),
      data: [...(ix.data ?? [])],
    })),
  };
}

it("uses Kora as fee payer, funds only the missing account, and takes the quoted fee in collateral", async () => {
  const a = await setup();
  const tx = decode(await buildForkTradeTransaction({
    ...a,
    outcomeAccounts: { yes: "missing", no: "existing" },
    action: { type: "swap", direction: "UsdcToYes", amountIn: 500_000n, minOutput: 200_000n },
  }));
  const market = await forkPdas.market(a.marketId);
  const yes = await tokenAta(a.trader, await forkPdas.yesMint(market));
  expect(tx.signatures).toEqual({ [a.kora.feePayer]: null, [a.trader]: null });
  const [create, setClose, swap, pay] = tx.instructions.slice(1);
  expect(tx.instructions).toHaveLength(5);
  expect(create.keys?.slice(0, 3)).toEqual([a.kora.feePayer, yes, a.trader]);
  expect(create.data).toEqual([0]);
  expect(setClose.keys).toEqual([yes, a.trader]);
  expect(setClose.data.slice(0, 3)).toEqual([6, 3, 1]);
  expect(swap.data.slice(8)).toEqual([0, 32, 161, 7, 0, 0, 0, 0, 0, 64, 13, 3, 0, 0, 0, 0, 0]);
  expect(pay.keys).toEqual([
    await tokenAta(a.trader, a.collateralMint),
    await tokenAta(a.kora.paymentWallet, a.collateralMint),
    a.trader,
  ]);
  expect(pay.data).toEqual([3, 16, 39, 0, 0, 0, 0, 0, 0]);
});

it("claims before closing sponsored accounts and sends their rent directly to the sponsor", async () => {
  const a = await setup();
  const tx = decode(await buildForkTradeTransaction({
    ...a,
    outcomeAccounts: { yes: { closeAuthority: a.kora.feePayer }, no: "existing" },
    action: { type: "claim" },
  }));
  const market = await forkPdas.market(a.marketId);
  const yes = await tokenAta(a.trader, await forkPdas.yesMint(market));
  const [, claim, close, pay] = tx.instructions;
  expect(tx.instructions).toHaveLength(4);
  expect(claim.data.slice(0, 8)).toEqual([161, 215, 24, 59, 14, 236, 242, 221]);
  expect(close).toEqual({ keys: [yes, a.kora.feePayer, a.kora.feePayer], data: [9] });
  expect(pay.data[0]).toBe(3);
});
