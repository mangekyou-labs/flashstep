import { generateKeyPair, getAddressFromPublicKey, signBytes } from "@solana/kit";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBroadcastCatalog } from "../src/broadcast.ts";
import { planJob, type PlannedJob } from "../src/streamer-jobs.ts";
import { startStreamerServer } from "../src/streamer-http.ts";
import { buildOpenMessage, buildRegisterMessage, StreamDesk } from "../src/streams.ts";

const MINT = "BonkerMint1111111111111111111111111111111111";
const NOW = 1_800_000_000;
let server: Awaited<ReturnType<typeof startStreamerServer>>;
let url: string;
let wallet: string;
let sign: (t: string) => Promise<string>;
let pageText = "";
const opened: string[] = [];
const jobs: PlannedJob[] = [];

beforeAll(async () => {
  const kp = await generateKeyPair();
  wallet = await getAddressFromPublicKey(kp.publicKey);
  sign = async t => Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(t))).toString("base64");
  const desk = new StreamDesk({
    allowlist: new Set([wallet]),
    now: () => NOW,
    newCode: () => "FS-CODE1234",
    fetchStreamText: async () => pageText,
    pumpCreator: async () => null,
    open: async a => {
      opened.push(a.choice);
      const { streamer, platform, platformUrl } = a.stream;
      jobs.push({ ...await planJob({ ...a, now: NOW, ids: { next: () => 42n } }), broadcast: { streamer, platform, platformUrl } });
      return { offered: true, endPinnedAt: NOW + 450 };
    },
  });
  server = await startStreamerServer({ port: 0, desk, allowedOrigin: "http://app", broadcast: createBroadcastCatalog({ jobs: async () => jobs, isSplit: async () => false }) });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const post = (path: string, body: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("the Streamer console API", () => {
  it("registers, verifies by code, then opens, with each answer readable by the console", async () => {
    const reg = buildRegisterMessage({ platformUrl: "https://www.twitch.tv/devcook", mint: MINT, coin: "$BONKER", nonce: "a1", issuedAt: NOW });
    const r = await post("/streams", { wallet, message: reg, signature: await sign(reg) });
    expect(r.status).toBe(201);
    const { stream } = (await r.json()) as { stream: { id: string; code: string } };
    expect(stream.code).toBe("FS-CODE1234");
    expect(r.headers.get("access-control-allow-origin")).toBe("http://app");

    const open = buildOpenMessage({ streamId: stream.id, choice: "updown-5", nonce: "o1", issuedAt: NOW });
    const refused = await post("/open", { wallet, message: open, signature: await sign(open) });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ opened: false, reason: "unverified" });

    expect(await (await post(`/streams/${stream.id}/verify`, {})).json()).toMatchObject({ verified: false });
    pageText = `title ${stream.code}`;
    expect(await (await post(`/streams/${stream.id}/verify`, {})).json()).toEqual({ verified: true, via: "code" });

    const open2 = buildOpenMessage({ streamId: stream.id, choice: "updown-5", nonce: "o2", issuedAt: NOW });
    const ok = await post("/open", { wallet, message: open2, signature: await sign(open2) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ opened: true, endPinnedAt: NOW + 450 });
    expect(opened).toEqual(["updown-5"]);

    const list = (await (await fetch(`${url}/streams`)).json()) as { streams: Record<string, unknown>[] };
    expect(list.streams[0]).toMatchObject({ id: stream.id, verified: true, openMarkets: [{ choice: "updown-5", endPinnedAt: NOW + 450 }] });
    expect(JSON.stringify(list)).not.toContain("FS-CODE1234");

    const overlay = await fetch(`${url}/broadcast/${stream.id}`);
    expect(await overlay.json()).toMatchObject({ id: stream.id, streamer: wallet, markets: [{ id: "42", windowMin: 5 }] });
    expect(await (await fetch(`${url}/referral/42`)).json()).toEqual({ marketId: "42", streamer: wallet });
    expect((await fetch(`${url}/referral/43`)).status).toBe(404);
    expect(await (await fetch(`${url}/market/42`)).json()).toMatchObject({ id: stream.id, markets: [{ id: "42" }] });
  });

  it("answers a bad body with 400 and an unknown route with 404", async () => {
    expect((await post("/open", { nope: true })).status).toBe(400);
    expect((await fetch(`${url}/nothing`)).status).toBe(404);
  });
});
