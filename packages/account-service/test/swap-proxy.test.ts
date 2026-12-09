import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createSwapProxy } from "../src/swap-proxy.ts";

let close: (() => void) | undefined;
afterEach(() => close?.());

const TAKER = "11111111111111111111111111111112";

async function boot() {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ transaction: "AAA", requestId: "r1" }), { status: 200 });
  }) as typeof fetch;
  const handler = createSwapProxy({ apiKey: "KEY", baseUrl: "https://jup.test/swap/v2", fetchFn });
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>(r => server.listen(0, r));
  close = () => server.close();
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}

describe("swap proxy", () => {
  it("forwards an order with the server's API key", async () => {
    const { base, calls } = await boot();
    const q = new URLSearchParams({ inputMint: "So11111111111111111111111111111111111111112", outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: "1000", taker: TAKER });
    const r = await fetch(`${base}/swap/order?${q}`);
    expect(r.status).toBe(200);
    expect(calls[0].url).toBe(`https://jup.test/swap/v2/order?${q}`);
    expect((calls[0].init?.headers as Record<string, string>)["x-api-key"]).toBe("KEY");
  });
  it("drops payer and referral parameters so Jupiter's gasless sponsorship stays on", async () => {
    const { base, calls } = await boot();
    const q = new URLSearchParams({ inputMint: "a", outputMint: "b", amount: "1", taker: TAKER, payer: "x", referralAccount: "y", referralFee: "50", receiver: "z" });
    await fetch(`${base}/swap/order?${q}`);
    const sent = new URL(calls[0].url).searchParams;
    expect([...sent.keys()].sort()).toEqual(["amount", "inputMint", "outputMint", "taker"]);
  });
  it("refuses an order without a taker, and forwards execute with the key", async () => {
    const { base, calls } = await boot();
    expect((await fetch(`${base}/swap/order?inputMint=a&outputMint=b&amount=1`)).status).toBe(400);
    const r = await fetch(`${base}/swap/execute`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ signedTransaction: "AAA", requestId: "r1", payer: "x" }) });
    expect(r.status).toBe(200);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ signedTransaction: "AAA", requestId: "r1" });
  });
});
