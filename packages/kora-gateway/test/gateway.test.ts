import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { startGateway, type GatewayConfig } from "../src/gateway.ts";
import { createBudget } from "../src/budget.ts";
import { STREAM_TRADE_COMPUTE_UNITS } from "@flashstep/predict-client";
import { createPrivyVerifier } from "../src/privy.ts";
import { TERMS, world } from "./helpers.ts";
import { APP_ID, mintIdentityToken, privyKeys } from "./privy-token.ts";

const ORIGIN = "https://game.example";
const KEY = "private-kora-key";

type KoraCall = { method: string; params: Record<string, unknown>; apiKey: string | null };

const keys = privyKeys();
const LIMITS = { perWalletTxs: 5, demoTxs: 50, demoLamports: 10n ** 9n, perWalletAtas: 9, windowSecs: 3600 };

async function setup(over: { store?: GatewayConfig["budget"]; allowMemo?: boolean; budget?: Parameters<typeof createBudget>[0]; koraDown?: boolean; koraPayer?: string; markets?: "none"; existing?: boolean; now?: number; resolved?: boolean; holds?: [yes: bigint, no: bigint]; termsFail?: string; marketFail?: string } = {}) {
  const w = await world();
  const calls: KoraCall[] = [];
  const chainReads: string[] = [];
  const kora: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ method: body.method, params: body.params, apiKey: new Headers(init?.headers).get("x-api-key") });
    if (over.koraDown) throw new Error("down");
    const result = body.method === "getPayerSigner"
      ? { signer_address: over.koraPayer ?? w.payer.address, payment_address: w.payer.address }
      : { signed_transaction: body.params.transaction, signer_pubkey: body.params.signer_key };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
  };
  const server = await startGateway({
    port: 0, koraUrl: "http://kora.internal", payer: w.payer.address, koraApiKey: KEY, fetchFn: kora, allowedOrigins: [ORIGIN],
    collateralMint: w.ctx().collateralMint, maxComputeUnits: STREAM_TRADE_COMPUTE_UNITS, allowMemo: over.allowMemo ?? false,
    findMarket: async a => {
      chainReads.push("market");
      if (over.marketFail) throw new Error(over.marketFail);
      return over.markets === "none" ? null : w.ctx([w.stream({ resolved: over.resolved ?? false })]).findMarket(a);
    },
    budget: over.store ?? createBudget(over.budget ?? LIMITS),
    authenticate: createPrivyVerifier({ appId: APP_ID, verificationKey: keys.pem }),
    accountExists: async () => over.existing ?? false,
    tokenBalance: await w.holding(...(over.holds ?? [0n, 0n])),
    claimTerms: async () => { chainReads.push("terms"); if (over.termsFail) throw new Error(over.termsFail); return TERMS; },
    now: () => over.now ?? 1_000,
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const asTrader = { origin: ORIGIN, authorization: `Bearer ${mintIdentityToken(keys.privateKey, [w.trader.address])}` };
  const rpc = async (method: string, params: unknown, headers: Record<string, string> = asTrader) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }) });
    return { status: r.status, headers: r.headers, body: (await r.json().catch(() => null)) as any };
  };
  return { w, calls, chainReads, server, url, rpc, asTrader };
}

let open: Server[] = [];
afterEach(() => Promise.all(open.splice(0).map(s => new Promise(r => s.close(r)))));
const boot = async (over: Parameters<typeof setup>[0] = {}) => {
  const s = await setup(over);
  open.push(s.server);
  return s;
};

describe("the sponsorship gateway", () => {
  it("discovers the payer through Kora with the private API key", async () => {
    const g = await boot();
    const r = await g.rpc("getPayerSigner", []);
    expect(r.body.result.signer_address).toBe(g.w.payer.address);
    expect(g.calls[0]).toMatchObject({ method: "getPayerSigner", apiKey: KEY });
    expect(r.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("co-signs an allowed buy through Kora, sign-only, with the pinned signer key", async () => {
    const g = await boot();
    const wire = await g.w.sign(await g.w.trade());
    const r = await g.rpc("signTransaction", { transaction: wire, signer_key: g.w.payer.address, sig_verify: false });
    expect(r.body.result).toEqual({ signed_transaction: wire, signer_pubkey: g.w.payer.address });
    expect(g.calls.at(-1)).toMatchObject({ method: "signTransaction", apiKey: KEY, params: { transaction: wire, signer_key: g.w.payer.address, sig_verify: false } });
  });

  it("refuses a disallowed transaction before Kora is asked to sign", async () => {
    const g = await boot({ markets: "none" });
    const wire = await g.w.sign(await g.w.trade());
    const r = await g.rpc("signTransaction", { transaction: wire, signer_key: g.w.payer.address, sig_verify: false });
    expect(r.body.error.message).toContain("current Stream market");
    expect(g.calls.filter(c => c.method === "signTransaction")).toEqual([]);
  });

  it("co-signs a claim and a pair redemption days after the market ended, and no longer a buy", async () => {
    const now = 2_000_000_000 + 3 * 86_400;
    const sign = async (g: Awaited<ReturnType<typeof boot>>, unsigned: string) =>
      (await g.rpc("signTransaction", { transaction: await g.w.sign(unsigned), signer_key: g.w.payer.address, sig_verify: false })).body;
    const settled = await boot({ now, resolved: true });
    expect((await sign(settled, await settled.w.claim())).result.signer_pubkey).toBe(settled.w.payer.address);
    const stuck = await boot({ now, holds: [10_451_584n, 10_057_135n] });
    expect((await sign(stuck, await stuck.w.redeem(10_057_135n))).result.signer_pubkey).toBe(stuck.w.payer.address);
    const signed = stuck.calls.length;
    expect((await sign(stuck, await stuck.w.redeem(10_057_136n))).error.message).toContain("more pairs than the Trader holds");
    expect((await sign(stuck, await stuck.w.trade())).error.message).toContain("no longer takes trades");
    expect(stuck.calls.length).toBe(signed); // Kora was not asked
  });

  it("tells a Trader their claim's terms, and only their own, on a resolved Stream market, without asking Kora", async () => {
    const g = await boot({ resolved: true });
    const params = { trader: g.w.trader.address, market: g.w.market.address };
    expect((await g.rpc("getClaimTerms", params)).body.result).toEqual({ missing: [], refund_lamports: "1508950" });
    expect((await g.rpc("getClaimTerms", { ...params, trader: g.w.authority.address })).body.error.message).toContain("not the embedded wallet");
    expect((await g.rpc("getClaimTerms", { ...params, market: g.w.authority.address })).body.error.message).toContain("not a resolved Stream market");
    expect((await g.rpc("getClaimTerms", { ...params, market: "nonsense" })).body.error.code).toBe(-32602);
    expect((await g.rpc("getClaimTerms", params, { origin: ORIGIN })).body.error.code).toBe(-32001);
    expect(g.calls).toEqual([]);
    const early = await boot();
    expect((await early.rpc("getClaimTerms", { trader: early.w.trader.address, market: early.w.market.address })).body.error.message).toContain("not a resolved Stream market");
    const empty = await boot({ resolved: true, termsFail: "there is nothing to claim" });
    expect((await empty.rpc("getClaimTerms", { trader: empty.w.trader.address, market: empty.w.market.address })).body.error.message).toBe("Not sponsored: there is nothing to claim");
  });

  it("refuses a signer_key that is not the pinned payer", async () => {
    const g = await boot();
    const wire = await g.w.sign(await g.w.trade());
    for (const signer_key of [g.w.trader.address, undefined]) {
      const r = await g.rpc("signTransaction", { transaction: wire, signer_key, sig_verify: false });
      expect(r.body.error.message).toContain("signer_key");
    }
    expect(g.calls.filter(c => c.method === "signTransaction")).toEqual([]);
  });

  it("exposes no other Kora method, and no batches", async () => {
    const g = await boot();
    for (const method of ["signAndSendTransaction", "transferTransaction", "getConfig", "estimateTransactionFee"]) {
      expect((await g.rpc(method, {})).body.error.code).toBe(-32601);
    }
    const batch = await fetch(g.url, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: "[]" });
    expect((await batch.json() as any).error.code).toBe(-32600);
    expect(g.calls).toEqual([]);
  });

  it("scopes CORS to the configured origins", async () => {
    const g = await boot();
    const pre = await fetch(g.url, { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "content-type, authorization" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(pre.headers.get("access-control-allow-headers")).toBe("content-type, authorization");
    const bad = await g.rpc("getPayerSigner", [], { origin: "https://evil.example" });
    expect(bad.status).toBe(403);
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
    expect((await fetch(g.url, { method: "OPTIONS", headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect(g.calls).toEqual([]);
  });

  it("answers /health without touching Kora", async () => {
    const g = await boot();
    const r = await fetch(`${g.url}/health`);
    expect(r.status).toBe(200);
    expect(g.calls).toEqual([]);
  });

  it("does not repeat an RPC's or a file's error text to the browser", async () => {
    const g = await boot({ resolved: true, marketFail: "Failed to parse URL from https://rpc.example/?api-key=secret" });
    const signed = await g.rpc("signTransaction", { transaction: await g.w.sign(await g.w.claim()), signer_key: g.w.payer.address, sig_verify: false });
    const terms = await g.rpc("getClaimTerms", { trader: g.w.trader.address, market: g.w.market.address });
    for (const r of [signed, terms]) {
      expect(r.body.error.message).toContain("market could not be read, try again");
      expect(JSON.stringify(r.body)).not.toContain("secret");
    }
  });

  it("fails closed if the asynchronous allowance store is unavailable", async () => {
    const messages: string[] = [];
    const g = await boot({ store: { reserve: async (_wallet, _lamports, _atas, message) => {
      messages.push(message);
      throw new Error("private storage detail");
    } } });
    const params = { transaction: await g.w.sign(await g.w.trade()), signer_key: g.w.payer.address };
    for (let i = 0; i < 2; i++) {
      const { body } = await g.rpc("signTransaction", params);
      expect(body.error).toBeDefined();
      expect(JSON.stringify(body)).not.toContain("private storage detail");
    }
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(messages[0]).toBe(messages[1]);
    expect(g.calls).toHaveLength(0);
  });

  it("enforces per-wallet budgets", async () => {
    const g = await boot({ budget: { ...LIMITS, perWalletTxs: 1 } });
    const wire = await g.w.sign(await g.w.trade());
    const params = { transaction: wire, signer_key: g.w.payer.address, sig_verify: false };
    expect((await g.rpc("signTransaction", params)).body.result).toBeDefined();
    expect((await g.rpc("signTransaction", params)).body.error.message).toContain("wallet");
  });

  it("reports an unreachable Kora as unavailable, never as a signature", async () => {
    const g = await boot({ koraDown: true });
    const r = await g.rpc("getPayerSigner", []);
    expect(r.status).toBe(502);
  });

  it("refuses discovery when Kora reports a payer other than the configured one", async () => {
    const g = await boot({ koraPayer: "11111111111111111111111111111111" });
    const r = await g.rpc("getPayerSigner", []);
    expect(r.status).toBe(502);
    expect(r.body.error.message).toContain("configured");
  });

  describe("Trader eligibility", () => {
    const sign = async (g: Awaited<ReturnType<typeof boot>>) =>
      ({ transaction: await g.w.sign(await g.w.trade()), signer_key: g.w.payer.address, sig_verify: false });
    const bearer = (token: string) => ({ origin: ORIGIN, authorization: `Bearer ${token}` });
    const signCalls = (g: Awaited<ReturnType<typeof boot>>) => g.calls.filter(c => c.method === "signTransaction");

    it("refuses signTransaction without a Privy token, before Kora is asked to sign", async () => {
      const g = await boot();
      for (const headers of [{ origin: ORIGIN }, bearer("junk"), { origin: ORIGIN, authorization: "Basic abc" }]) {
        const r = await g.rpc("signTransaction", await sign(g), headers);
        expect(r.body.error).toMatchObject({ code: -32001 });
      }
      expect(signCalls(g)).toEqual([]);
    });

    it("refuses a token from another app, an expired one, and one signed with another key", async () => {
      const g = await boot();
      const wallet = [g.w.trader.address];
      for (const token of [
        mintIdentityToken(keys.privateKey, wallet, { claims: { aud: "other-app" } }),
        mintIdentityToken(keys.privateKey, wallet, { claims: { exp: 1_000 } }),
        mintIdentityToken(privyKeys().privateKey, wallet),
      ]) {
        expect((await g.rpc("signTransaction", await sign(g), bearer(token))).body.error).toMatchObject({ code: -32001 });
      }
      expect(signCalls(g)).toEqual([]);
    });

    it("refuses a signed-in user whose linked embedded wallet is not the Trader, and one with no wallet", async () => {
      const g = await boot();
      const other = (await world()).trader.address;
      for (const wallets of [[other], []]) {
        const r = await g.rpc("signTransaction", await sign(g), bearer(mintIdentityToken(keys.privateKey, wallets)));
        expect(r.body.error).toMatchObject({ code: -32001, message: expect.stringContaining("wallet") });
      }
      expect(signCalls(g)).toEqual([]);
    });

    it("reads nothing from the chain for a claim by a Trader who is not the signed-in user's wallet", async () => {
      const g = await boot({ resolved: true });
      const other = (await world()).trader.address;
      const params = { transaction: await g.w.sign(await g.w.claim()), signer_key: g.w.payer.address, sig_verify: false };
      const r = await g.rpc("signTransaction", params, bearer(mintIdentityToken(keys.privateKey, [other])));
      expect(r.body.error).toMatchObject({ code: -32001, message: "The Trader is not the embedded wallet linked to your account." });
      expect(g.chainReads).toEqual([]);
    });

    it("sponsors a Trader whose token links their embedded wallet, among several", async () => {
      const g = await boot();
      const other = (await world()).trader.address;
      const r = await g.rpc("signTransaction", await sign(g), bearer(mintIdentityToken(keys.privateKey, [other, g.w.trader.address])));
      expect(r.body.result.signer_pubkey).toBe(g.w.payer.address);
    });

    it("requires a valid Privy token for getPayerSigner too", async () => {
      const g = await boot();
      expect((await g.rpc("getPayerSigner", [], { origin: ORIGIN })).body.error).toMatchObject({ code: -32001 });
      expect((await g.rpc("getPayerSigner", [], bearer("junk"))).body.error).toMatchObject({ code: -32001 });
      expect(g.calls).toEqual([]);
      expect((await g.rpc("getPayerSigner", [])).body.result.signer_address).toBe(g.w.payer.address);
    });

    it("caps the token accounts the sponsor creates for one wallet, counting only accounts that do not exist yet", async () => {
      const fresh = await boot({ budget: { ...LIMITS, perWalletAtas: 5 } });
      const params = await sign(fresh);
      expect((await fresh.rpc("signTransaction", params)).body.result).toBeDefined();
      expect((await fresh.rpc("signTransaction", params)).body.error).toMatchObject({ code: -32004, message: expect.stringContaining("token accounts") });
      const funded = await boot({ budget: { ...LIMITS, perWalletAtas: 1 }, existing: true });
      const again = await sign(funded);
      expect((await funded.rpc("signTransaction", again)).body.result).toBeDefined();
      expect((await funded.rpc("signTransaction", again)).body.result).toBeDefined();
    });
  });
});
