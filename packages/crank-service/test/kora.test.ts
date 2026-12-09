import { buildOpenTransaction, forkLookupTableAddresses, type OpenMarketParams } from "@flashstep/predict-client";
import { address, generateKeyPairSigner, getBase64EncodedWireTransaction, getTransactionDecoder, partiallySignTransaction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { koraRpc, vetOpening } from "../src/kora.ts";
import type { ForkPlan } from "../src/streams.ts";

const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n };

async function world() {
  const [streamer, kora, mint, usdc, other, lut] = await Promise.all(Array.from({ length: 6 }, () => generateKeyPairSigner()));
  const base = { streamer: streamer.address, mint: mint.address, collateralMint: usdc.address, startReading: other.address, startPinnedAt: 1_800_000_000 };
  const legs: OpenMarketParams[] = [{ ...base, name: "Up?", marketId: 5n, readingId: 5n, menu: "UpDown5", thresholdLamports: 0n, initialPriceBps: 0 }];
  const plan: ForkPlan = { streamId: "s", mint: mint.address, startPinnedAt: base.startPinnedAt, endPinnedAt: base.startPinnedAt + 330, legs: [{ marketId: "5", menu: "UpDown5", readingId: "5" }] };
  const sign = async (legsIn: OpenMarketParams[], signer = streamer, lookup = false) => {
    const t = await buildOpenTransaction({ legs: legsIn, feePayer: kora.address, blockhash: BLOCKHASH, ...(lookup ? { lookupTable: { address: lut.address, addresses: await forkLookupTableAddresses(usdc.address) } } : {}) });
    return getBase64EncodedWireTransaction(await partiallySignTransaction([signer.keyPair], getTransactionDecoder().decode(Buffer.from(t.unsignedWire, "base64"))));
  };
  return { streamer, kora, legs, plan, sign, args: { wallet: streamer.address as string, feePayer: kora.address as string, plan } };
}

describe("vetting what Kora is asked to pay for", () => {
  it("accepts exactly the planned opening, signed by the Streamer", async () => {
    const w = await world();
    expect(await vetOpening(await w.sign(w.legs), w.args)).toEqual({ ok: true });
  });

  it("refuses a market the desk did not plan", async () => {
    const w = await world();
    const wire = await w.sign([{ ...w.legs[0], marketId: 6n, readingId: 6n }]);
    expect(await vetOpening(wire, w.args)).toMatchObject({ ok: false, reason: expect.stringContaining("planned") });
  });

  it("refuses a transaction the Streamer did not sign", async () => {
    const w = await world();
    const stranger = await generateKeyPairSigner();
    void stranger;
    const wire = await w.sign(w.legs, w.kora);
    expect((await vetOpening(wire, w.args)).ok).toBe(false);
    const unsigned = (await buildOpenTransaction({ legs: w.legs, feePayer: w.kora.address, blockhash: BLOCKHASH })).unsignedWire;
    expect(await vetOpening(unsigned, w.args)).toMatchObject({ ok: false });
  });

  it("refuses another fee payer and extra instructions", async () => {
    const w = await world();
    expect(await vetOpening(await w.sign(w.legs), { ...w.args, feePayer: address("11111111111111111111111111111112") })).toMatchObject({ ok: false });
    // a legs list of two (a pair's shape) does not match a one-leg plan
    const two = await w.sign([w.legs[0], { ...w.legs[0], marketId: 6n }], w.streamer, true);
    expect((await vetOpening(two, w.args)).ok).toBe(false);
  });
});

describe("Kora's JSON-RPC", () => {
  it("sends signAndSendTransaction and returns the signature", async () => {
    const calls: { method: string; params: unknown }[] = [];
    const k = koraRpc("http://kora", { apiKey: "k", fetchFn: (async (_u: string, init: RequestInit) => {
      calls.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ result: { signature: "SIG" } }));
    }) as never });
    expect(await k.signAndSend("AAA")).toEqual({ signature: "SIG" });
    expect(calls[0]).toMatchObject({ method: "signAndSendTransaction", params: { transaction: "AAA" } });
  });

  it("throws Kora's error", async () => {
    const k = koraRpc("http://kora", { fetchFn: (async () => new Response(JSON.stringify({ error: { message: "nope" } }))) as never });
    await expect(k.signAndSend("AAA")).rejects.toThrow("nope");
  });
});
