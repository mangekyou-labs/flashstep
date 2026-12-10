import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { startGateway } from "../src/gateway.ts";
import { createBudget } from "../src/budget.ts";
import { world } from "./helpers.ts";

const ORIGIN = "https://game.example";
const KEY = "private-kora-key";

type KoraCall = { method: string; params: Record<string, unknown>; apiKey: string | null };

async function setup(over: { allowMemo?: boolean; budget?: Parameters<typeof createBudget>[0]; koraDown?: boolean; koraPayer?: string; markets?: "none" } = {}) {
  const w = await world();
  const calls: KoraCall[] = [];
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
    collateralMint: w.ctx().collateralMint, maxComputeUnits: 1_400_000, allowMemo: over.allowMemo ?? false,
    findMarket: over.markets === "none" ? async () => null : w.ctx().findMarket,
    budget: createBudget(over.budget ?? { perWalletTxs: 5, demoTxs: 50, demoLamports: 10n ** 9n, windowSecs: 3600 }),
    now: () => 1_000,
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const rpc = async (method: string, params: unknown, headers: Record<string, string> = { origin: ORIGIN }) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }) });
    return { status: r.status, headers: r.headers, body: (await r.json().catch(() => null)) as any };
  };
  return { w, calls, server, url, rpc };
}

let open: Server[] = [];
afterEach(() => Promise.all(open.splice(0).map(s => new Promise(r => s.close(r)))));
const boot = async (over: Parameters<typeof setup>[0] = {}) => {
  const s = await setup(over);
  open.push(s.server);
  return s;
};

describe("the sponsorship gateway", () => {
  it("discovers the payer through Kora with the private API key, and pins it", async () => {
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
    const pre = await fetch(g.url, { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(pre.headers.get("access-control-allow-headers")).toBe("content-type");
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

  it("enforces per-wallet budgets", async () => {
    const g = await boot({ budget: { perWalletTxs: 1, demoTxs: 9, demoLamports: 10n ** 9n, windowSecs: 3600 } });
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

  it("refuses to pin a payer other than the one the operator named", async () => {
    const g = await boot({ koraPayer: "11111111111111111111111111111111" });
    const wire = await g.w.sign(await g.w.trade());
    const r = await g.rpc("signTransaction", { transaction: wire, signer_key: g.w.payer.address, sig_verify: false });
    expect(r.body.error).toBeDefined();
    expect(g.calls.filter(c => c.method === "signTransaction")).toEqual([]);
  });
});
