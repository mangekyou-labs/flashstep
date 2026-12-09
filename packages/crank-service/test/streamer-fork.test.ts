import { buildOpenTransaction, forkPdas } from "@flashstep/predict-client";
import { generateKeyPairSigner, getAddressFromPublicKey, getTransactionDecoder, partiallySignTransaction, signBytes, getBase64EncodedWireTransaction } from "@solana/kit";
import type { AddressInfo } from "node:net";
import type { Address } from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KoraPort } from "../src/kora.ts";
import { startStreamerServer } from "../src/streamer-http.ts";
import { planForkJob, keeperJob } from "../src/streamer-jobs.ts";
import { buildOpenMessage, buildRegisterMessage, StreamDesk } from "../src/streams.ts";

const NOW = 1_800_000_000;
const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n };
let server: Awaited<ReturnType<typeof startStreamerServer>>;
let url: string;
let streamerKp: Awaited<ReturnType<typeof generateKeyPairSigner>>;
let kora: Awaited<ReturnType<typeof generateKeyPairSigner>>;
let mint: Address;
const sent: string[] = [];
const planned: { keeper: unknown }[] = [];
let id = 500n;

const fakeKora: KoraPort = { signAndSend: async tx => (sent.push(tx), { signature: "FAKE-SIG" }) };

beforeAll(async () => {
  streamerKp = await generateKeyPairSigner();
  kora = await generateKeyPairSigner();
  mint = (await generateKeyPairSigner()).address;
  const desk = new StreamDesk({
    allowlist: new Set([streamerKp.address]),
    now: () => NOW,
    newCode: () => "FS-CODE1234",
    fetchStreamText: async () => "FS-CODE1234",
    pumpCreator: async () => null,
    open: async ({ stream, choice }) => {
      const p = await planForkJob({ now: NOW, choice, stream, ids: { next: () => id++ } });
      planned.push({ keeper: keeperJob(p) });
      return { offered: true, endPinnedAt: p.endPinnedAt, plan: p.plan };
    },
  });
  server = await startStreamerServer({
    port: 0, desk, allowedOrigin: "http://app",
    fork: { kora: fakeKora, feePayer: kora.address, pairTerms: async () => null },
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const post = (path: string, body: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const sign = async (t: string) => Buffer.from(await signBytes(streamerKp.keyPair.privateKey, new TextEncoder().encode(t))).toString("base64");

describe("Streamer-signed openings through the desk and a fake Kora", () => {
  it("plans the opening without creating a market, then Kora sends the Streamer's transaction", async () => {
    const reg = buildRegisterMessage({ platformUrl: "https://www.twitch.tv/devcook", mint, coin: "$BONKER", nonce: "a1", issuedAt: NOW });
    const { stream } = (await (await post("/streams", { wallet: streamerKp.address, message: reg, signature: await sign(reg) })).json()) as { stream: { id: string } };
    expect((await (await post(`/streams/${stream.id}/verify`, {})).json())).toMatchObject({ verified: true });

    const open = buildOpenMessage({ streamId: stream.id, choice: "updown-5", nonce: "o1", issuedAt: NOW });
    const r = (await (await post("/open", { wallet: streamerKp.address, message: open, signature: await sign(open) })).json()) as { opened: boolean; plan: { legs: { marketId: string }[] } };
    expect(r.opened).toBe(true);
    // The Crank's keeper is handed nothing: the Streamer opens it.
    expect(planned).toEqual([{ keeper: null }]);

    const pl = (await (await fetch(`${url}/plan/${stream.id}`)).json()) as { plans: { plan: typeof r.plan; terms: { marketId: string; thresholdLamports: string; initialPriceBps: number }[] }[]; feePayer: string };
    expect(pl.feePayer).toBe(kora.address);
    const [{ plan, terms }] = pl.plans;
    expect(terms).toEqual([{ marketId: plan.legs[0].marketId, thresholdLamports: "0", initialPriceBps: 0 }]);

    // The console builds and signs; Kora is only the fee payer.
    const t = await buildOpenTransaction({
      feePayer: kora.address, blockhash: BLOCKHASH,
      legs: [{ streamer: streamerKp.address, mint, collateralMint: mint, startReading: mint, name: "Up?", marketId: BigInt(plan.legs[0].marketId), readingId: BigInt(plan.legs[0].marketId), menu: "UpDown5", startPinnedAt: NOW + 120, thresholdLamports: 0n, initialPriceBps: 0 }],
    });
    const signed = getBase64EncodedWireTransaction(await partiallySignTransaction([streamerKp.keyPair], getTransactionDecoder().decode(Buffer.from(t.unsignedWire, "base64"))));
    const ok = await post("/kora/submit", { wallet: streamerKp.address, transaction: signed });
    expect(await ok.json()).toEqual({ signature: "FAKE-SIG" });
    expect(sent).toEqual([signed]);

    // A transaction for a market nobody planned is refused and never reaches Kora.
    const t2 = await buildOpenTransaction({
      feePayer: kora.address, blockhash: BLOCKHASH,
      legs: [{ streamer: streamerKp.address, mint, collateralMint: mint, startReading: mint, name: "Up?", marketId: 999n, readingId: 999n, menu: "UpDown5", startPinnedAt: NOW + 120, thresholdLamports: 0n, initialPriceBps: 0 }],
    });
    const bad = getBase64EncodedWireTransaction(await partiallySignTransaction([streamerKp.keyPair], getTransactionDecoder().decode(Buffer.from(t2.unsignedWire, "base64"))));
    const refused = await post("/kora/submit", { wallet: streamerKp.address, transaction: bad });
    expect(refused.status).toBe(422);
    expect(sent.length).toBe(1);
    void forkPdas;
  });

  it("answers a pair with no terms and a reason when the coin's inputs are not available", async () => {
    const streams = (await (await fetch(`${url}/streams`)).json()) as { streams: { id: string }[] };
    const sid = streams.streams[0].id;
    const open = buildOpenMessage({ streamId: sid, choice: "pair-20", nonce: "o2", issuedAt: NOW });
    const r = (await (await post("/open", { wallet: streamerKp.address, message: open, signature: await sign(open) })).json()) as { opened: boolean };
    expect(r.opened).toBe(true);
    const pl = (await (await fetch(`${url}/plan/${sid}`)).json()) as { plans: { plan: { legs: unknown[] }; terms: unknown; reason?: string }[] };
    const pair = pl.plans.find(p => p.plan.legs.length === 2)!;
    expect(pair.terms).toBeNull();
    expect(pair.reason).toMatch(/not offered/i);
  });
});
