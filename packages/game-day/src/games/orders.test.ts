import { describe, expect, it } from "vitest";
import { GameOrderError, runGameClaim, runGameOrder } from "./orders";

const b64 = (s: string) => btoa(s);

function harness(opts: { build?: { status: number; body: unknown }; simErr?: unknown; exec?: { status: number; body: unknown } } = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  let signed = false;
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (url.endsWith("/game/orders")) return json(opts.build?.status ?? 200, opts.build?.body ?? { transaction: b64("tx"), execution: { context: { ownerPubkey: "W" } }, order: { orderPubkey: "ord" } });
    if (url === "https://rpc.test" && String(init?.body).includes("sendTransaction")) return json(200, { result: "claimsig" });
    if (url === "https://rpc.test") return json(200, { result: { value: { err: opts.simErr ?? null } } });
    if (url.endsWith("/game/execute")) return json(opts.exec?.status ?? 200, opts.exec?.body ?? { status: "Success", signature: "sig" });
    return json(404, {});
  }) as unknown as typeof fetch;
  const sign = async (tx: Uint8Array) => ((signed = true), tx);
  return { calls, fetchFn, sign, wasSigned: () => signed };
}
const base = { base: "https://slate.test", rpc: "https://rpc.test" };
const buy = { kind: "buy" as const, marketId: "m", isYes: true, usd: 10, expectedPriceCents: 64 };

describe("running a Game order", () => {
  it("builds, simulates the exact transaction without signature checks, signs, then executes with the context", async () => {
    const h = harness();
    const r = await runGameOrder({ ...base, order: buy, sign: h.sign, fetchFn: h.fetchFn });
    expect(r.signature).toBe("sig");
    expect(h.calls.map(c => c.url)).toEqual(["https://slate.test/game/orders", "https://rpc.test", "https://slate.test/game/execute"]);
    expect(h.calls[0].init?.credentials).toBe("include");
    const sim = JSON.parse(h.calls[1].init!.body as string);
    expect(sim.method).toBe("simulateTransaction");
    expect(sim.params[0]).toBe(b64("tx"));
    expect(sim.params[1]).toMatchObject({ sigVerify: false, encoding: "base64" });
    expect(JSON.parse(h.calls[2].init!.body as string)).toMatchObject({ signedTransaction: b64("tx"), context: { ownerPubkey: "W" } });
  });

  it("refuses to sign when the simulation fails", async () => {
    const h = harness({ simErr: { InstructionError: [0, "Custom"] } });
    await expect(runGameOrder({ ...base, order: buy, sign: h.sign, fetchFn: h.fetchFn })).rejects.toThrow(/won't ask your wallet to sign/);
    expect(h.wasSigned()).toBe(false);
    expect(h.calls.some(c => c.url.endsWith("/game/execute"))).toBe(false);
  });

  it("surfaces the proxy's refusal, with the new price when it moved", async () => {
    const h = harness({ build: { status: 409, body: { reason: "moved", error: "The price moved.", priceCents: 66 } } });
    const e = await runGameOrder({ ...base, order: buy, sign: h.sign, fetchFn: h.fetchFn }).catch(x => x);
    expect(e).toBeInstanceOf(GameOrderError);
    expect(e).toMatchObject({ reason: "moved", priceCents: 66, message: "The price moved." });
    expect(h.wasSigned()).toBe(false);
  });

  it("reports a failed execution", async () => {
    const h = harness({ exec: { status: 400, body: { status: "Failed", error: "expired" } } });
    await expect(runGameOrder({ ...base, order: buy, sign: h.sign, fetchFn: h.fetchFn })).rejects.toThrow(/expired/);
  });

  it("sells by position pubkey", async () => {
    const h = harness();
    await runGameOrder({ ...base, order: { kind: "sell", positionPubkey: "P" }, sign: h.sign, fetchFn: h.fetchFn });
    expect(JSON.parse(h.calls[0].init!.body as string)).toEqual({ kind: "sell", positionPubkey: "P" });
  });
});

describe("claiming a position", () => {
  it("builds the claim, simulates, signs, and sends it from the Trader's own connection", async () => {
    const h = harness();
    const r = await runGameClaim({ ...base, positionPubkey: "P", sign: h.sign, fetchFn: h.fetchFn });
    expect(r).toEqual({ signature: "claimsig" });
    expect(JSON.parse(h.calls[0].init!.body as string)).toEqual({ kind: "claim", positionPubkey: "P" });
    expect(h.calls.map(c => c.url)).toEqual(["https://slate.test/game/orders", "https://rpc.test", "https://rpc.test"]);
    expect(JSON.parse(h.calls[2].init!.body as string)).toMatchObject({ method: "sendTransaction", params: [b64("tx"), { encoding: "base64", preflightCommitment: "confirmed" }] });
  });

  it("says the claim is automatic when Jupiter returns no transaction", async () => {
    const h = harness({ build: { status: 200, body: { message: "No claim required" } } });
    expect(await runGameClaim({ ...base, positionPubkey: "P", sign: h.sign, fetchFn: h.fetchFn })).toEqual({ signature: null });
    expect(h.wasSigned()).toBe(false);
  });

  it("surfaces 'not settled yet' and refuses to sign when the simulation fails", async () => {
    const early = harness({ build: { status: 409, body: { reason: "not-settled", error: "Polymarket hasn't settled this yet" } } });
    await expect(runGameClaim({ ...base, positionPubkey: "P", sign: early.sign, fetchFn: early.fetchFn })).rejects.toMatchObject({ reason: "not-settled" });
    const bad = harness({ simErr: { InstructionError: [0, "Custom"] } });
    await expect(runGameClaim({ ...base, positionPubkey: "P", sign: bad.sign, fetchFn: bad.fetchFn })).rejects.toThrow(/won't ask your wallet to sign/);
    expect(bad.wasSigned()).toBe(false);
  });
});
