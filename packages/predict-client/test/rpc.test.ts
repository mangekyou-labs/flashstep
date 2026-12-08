import { describe, expect, it } from "vitest";
import { claimFaucet, sendThroughTrustedRpc } from "../src/index.ts";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

describe("Predict's faucet", () => {
  it("posts the wallet and returns the amount", async () => {
    let seen: { url: string; body: string } | null = null;
    const f = (async (url: string, init: RequestInit) => ((seen = { url, body: String(init.body) }), json({ ok: true, signature: "sig", amount: 1000 }))) as unknown as typeof fetch;
    const r = await claimFaucet("https://faucet.example", "Wallet1111111111111111111111111111111111111", f);
    expect(seen).toEqual({ url: "https://faucet.example/api/faucet", body: JSON.stringify({ wallet: "Wallet1111111111111111111111111111111111111", role: "player" }) });
    expect(r).toEqual({ signature: "sig", amount: 1000 });
  });
  it("surfaces the faucet's own refusal (one claim per wallet per hour)", async () => {
    const f = (async () => json({ error: "This wallet already used the faucet — try again in 40 min" }, 429)) as unknown as typeof fetch;
    await expect(claimFaucet("https://faucet.example", "W", f)).rejects.toThrow(/try again in 40 min/);
  });
});

describe("sending through the trusted RPC", () => {
  it("refuses an endpoint that is not on the trusted list before sending anything", async () => {
    let called = false;
    const f = (async () => ((called = true), json({ result: "x" }))) as unknown as typeof fetch;
    await expect(sendThroughTrustedRpc("https://api.devnet.solana.com", ["https://swqos.example"], "AAA", f)).rejects.toThrow(/trusted/);
    expect(called).toBe(false);
  });
  it("sends with preflight on (the ticket already simulated) and returns the signature", async () => {
    let body: any;
    const f = (async (_u: string, init: RequestInit) => ((body = JSON.parse(String(init.body))), json({ result: "sigOK" }))) as unknown as typeof fetch;
    expect(await sendThroughTrustedRpc("https://swqos.example", ["https://swqos.example"], "AAA", f)).toBe("sigOK");
    expect(body.method).toBe("sendTransaction");
    expect(body.params[1]).toMatchObject({ encoding: "base64", skipPreflight: false });
  });
});
