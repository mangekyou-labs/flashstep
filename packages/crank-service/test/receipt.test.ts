import type { Address } from "@solana/kit";
import { describe, it, expect } from "vitest";
import { FAUCET_DEMO_MINT } from "@flashstep/predict-client";
import { payoutMatches } from "../src/receipt.ts";
import { MARKET, MINT } from "./helpers.ts";

describe("payout reconciliation", () => {
  const amount = 9007199254740993n;
  const expected = new Map<Address, bigint>([
    [MARKET, -amount],
    [MINT, amount],
  ]);
  const balance = (accountIndex: number, n: bigint) => ({
    accountIndex,
    mint: FAUCET_DEMO_MINT,
    uiTokenAmount: { amount: String(n) },
  });
  const before = [balance(0, amount + 1n)];
  const after = [balance(0, 1n), balance(1, amount)];
  it("accepts exact base units for a newly created account", () => {
    expect(payoutMatches([MARKET, MINT], before, after, FAUCET_DEMO_MINT, expected)).toBe(true);
  });
  it("rejects another mint, a missing account and an off-by-one transfer", () => {
    expect(payoutMatches([MARKET, MINT], before, after, MINT, expected)).toBe(false);
    expect(payoutMatches([MARKET], before, after, FAUCET_DEMO_MINT, expected)).toBe(false);
    expect(payoutMatches([MARKET, MINT], before, [after[0], balance(1, amount - 1n)], FAUCET_DEMO_MINT, expected)).toBe(false);
  });
});
