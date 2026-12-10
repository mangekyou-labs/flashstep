import { describe, expect, it, vi } from "vitest";
import { fetchBalances } from "./balances";

const rpc = (handlers: Record<string, unknown>) =>
  (async (url: string, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body));
    const key = `${url} ${method}${method === "getTokenAccountsByOwner" ? ` ${params[1].mint}` : ""}`;
    if (!(key in handlers)) throw new Error(`unexpected ${key}`);
    return new Response(JSON.stringify({ result: handlers[key] }));
  }) as typeof fetch;

const tokenResult = (ui: number[]) => ({ value: ui.map(n => ({ account: { data: { parsed: { info: { tokenAmount: { uiAmount: n } } } } } })) });

describe("fetchBalances", () => {
  it("reads SOL and USDC from mainnet and demo USDC from devnet, summing token accounts", async () => {
    const b = await fetchBalances({
      wallet: "W",
      mainnetRpc: "http://main",
      devnetRpc: "http://dev",
      usdcMint: "USDC",
      demoMint: "DEMO",
      fetchFn: rpc({
        "http://main getBalance": { value: 1_500_000_000 },
        "http://main getTokenAccountsByOwner USDC": tokenResult([12.5, 0.5]),
        "http://dev getTokenAccountsByOwner DEMO": tokenResult([100]),
      }),
    });
    expect(b).toEqual({ lamports: 1_500_000_000, sol: 1.5, usdc: 13, demo: 100 });
  });
  it("reads the Trader's Demo USDC when Games has no mainnet RPC", async () => {
    const fetchFn = vi.fn(rpc({ "http://dev getTokenAccountsByOwner DEMO": tokenResult([1000]) }));
    const balances = await fetchBalances({ wallet: "W", devnetRpc: "http://dev", usdcMint: "USDC", demoMint: "DEMO", fetchFn });

    expect(balances).toEqual({ lamports: 0, sol: 0, usdc: 0, demo: 1000 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("reports zero for a part that fails instead of failing the whole read", async () => {
    const b = await fetchBalances({ wallet: "W", mainnetRpc: "http://main", devnetRpc: "http://dev", usdcMint: "USDC", demoMint: "DEMO", fetchFn: rpc({ "http://main getBalance": { value: 5 } }) });
    expect(b).toEqual({ lamports: 5, sol: 5e-9, usdc: 0, demo: 0 });
  });
});
