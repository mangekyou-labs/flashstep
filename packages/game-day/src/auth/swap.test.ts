import { describe, expect, it } from "vitest";
import { fetchSolUsd, getUsdcPlan, runSwap, topUpPlan, SOL_MINT, USDC_MINT } from "./swap";

describe("getUsdcPlan", () => {
  it("swaps everything above 0.02 SOL, keeping 0.02 SOL back for Game fees", () => {
    expect(getUsdcPlan({ lamports: 1_000_000_000 })).toEqual({ inputMint: SOL_MINT, outputMint: USDC_MINT, amount: "980000000" });
  });
  it("offers nothing when the balance is at or near the 0.02 SOL kept back", () => {
    expect(getUsdcPlan({ lamports: 20_000_000 })).toBeNull();
    expect(getUsdcPlan({ lamports: 25_000_000 })).toBeNull(); // under 0.01 SOL to swap
  });
});

describe("topUpPlan", () => {
  it("swaps enough USDC for the gap up to 0.02 SOL, with 5% for price movement, rounded up to a cent", () => {
    // gap 0.02 SOL at $150 = $3.00, +5% = $3.15
    expect(topUpPlan({ lamports: 0, solUsd: 150 })).toEqual({ inputMint: USDC_MINT, outputMint: SOL_MINT, amount: "3150000" });
    // gap 0.01 SOL -> $1.50 +5% = $1.575, up to $1.58
    expect(topUpPlan({ lamports: 10_000_000, solUsd: 150 })?.amount).toBe("1580000");
  });
  it("offers nothing once the wallet holds about 0.02 SOL", () => {
    expect(topUpPlan({ lamports: 19_000_000, solUsd: 150 })).toBeNull();
  });
});

describe("runSwap", () => {
  const plan = { inputMint: SOL_MINT, outputMint: USDC_MINT, amount: "5" };
  it("fetches an order for the taker, signs the order's transaction and executes with the request id", async () => {
    const seen: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/swap/order")) return new Response(JSON.stringify({ transaction: btoa("unsigned"), requestId: "r1" }));
      expect(JSON.parse(String(init?.body))).toEqual({ signedTransaction: btoa("signed"), requestId: "r1" });
      return new Response(JSON.stringify({ status: "Success", signature: "SIG" }));
    }) as typeof fetch;
    const r = await runSwap({ base: "http://p", taker: "T", plan, fetchFn, sign: async b => new TextEncoder().encode(new TextDecoder().decode(b).replace("unsigned", "signed")) });
    expect(r).toEqual({ signature: "SIG" });
    expect(seen[0]).toMatch(/^GET http:\/\/p\/swap\/order\?/);
    expect(seen[0]).toContain("taker=T");
    expect(seen[0]).not.toMatch(/payer|referral/);
  });
  it("says why when Jupiter does not execute", async () => {
    const fetchFn = (async (url: string) =>
      url.includes("/order") ? new Response(JSON.stringify({ transaction: btoa("x"), requestId: "r" })) : new Response(JSON.stringify({ status: "Failed", error: "slippage" }))) as typeof fetch;
    await expect(runSwap({ base: "http://p", taker: "T", plan, fetchFn, sign: async b => b })).rejects.toThrow(/slippage/);
  });
});

describe("fetchSolUsd", () => {
  it("prices 0.1 SOL through an order quote, in dollars per SOL", async () => {
    let url = "";
    const fetchFn = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ transaction: "x", requestId: "r", outAmount: "15000000" }));
    }) as typeof fetch;
    expect(await fetchSolUsd({ base: "http://p", taker: "T", fetchFn })).toBe(150);
    expect(url).toContain("amount=100000000");
  });
  it("is null when there is no quote", async () => {
    expect(await fetchSolUsd({ base: "http://p", taker: "T", fetchFn: (async () => new Response("{}", { status: 500 })) as typeof fetch })).toBeNull();
  });
});
