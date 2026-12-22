import { describe, expect, it } from "vitest";
import { type ConsoleStream, buildOpenMessage, buildRegisterMessage, createConsoleClient, streamsOwnedBy } from "./console-client";

// Golden strings: packages/crank-service/src/streams.ts parses exactly these. Change both sides together.
describe("the signed messages", () => {
  it("open message matches the Crank's format", () => {
    expect(buildOpenMessage({ streamId: "stream-1", choice: "pair-20", nonce: "abc123", issuedAt: 1800000000 })).toBe(
      "Game day Streamer console\nOpen: pair-20\nStream: stream-1\nNonce: abc123\nIssued At: 1800000000",
    );
  });
  it("register message matches the Crank's format", () => {
    expect(buildRegisterMessage({ platformUrl: "https://www.twitch.tv/devcook", mint: "M1", coin: "$BONKER", nonce: "n1", issuedAt: 1800000000 })).toBe(
      "Game day Streamer console\nRegister a Stream\nURL: https://www.twitch.tv/devcook\nCoin: M1\nTicker: $BONKER\nNonce: n1\nIssued At: 1800000000",
    );
  });
});

function fake(responses: Record<string, { status: number; body: unknown }>) {
  const calls: { path: string; body: any }[] = [];
  const fetchFn = (async (url: string, init?: { body?: string }) => {
    const path = new URL(url).pathname;
    calls.push({ path, body: init?.body ? JSON.parse(init.body) : undefined });
    const r = responses[path] ?? { status: 404, body: {} };
    return { ok: r.status < 400, status: r.status, json: async () => r.body };
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}
const signer = { address: "WALLET", signMessage: async (b: Uint8Array) => Uint8Array.from(b.slice(0, 3)) };

describe("the console client", () => {
  it("signs the open message with the wallet and posts wallet, message and base64 signature", async () => {
    const f = fake({ "/open": { status: 200, body: { opened: true, choice: "updown-5", endPinnedAt: 9 } } });
    const c = createConsoleClient("http://crank", { fetchFn: f.fetchFn, now: () => 1_800_000_000, nonce: () => "nn1" });
    const r = await c.open(signer, "stream-1", "updown-5");
    expect(r).toEqual({ opened: true, choice: "updown-5", endPinnedAt: 9 });
    const sent = f.calls[0].body;
    expect(sent.wallet).toBe("WALLET");
    expect(sent.message).toBe(buildOpenMessage({ streamId: "stream-1", choice: "updown-5", nonce: "nn1", issuedAt: 1_800_000_000 }));
    expect(Buffer.from(sent.signature, "base64").toString()).toBe("Gam");
  });

  it("returns a refusal as data so the console can show its message", async () => {
    const f = fake({ "/open": { status: 409, body: { opened: false, reason: "limit", message: "This Stream already has that kind of market open" } } });
    const c = createConsoleClient("http://crank", { fetchFn: f.fetchFn });
    expect(await c.open(signer, "s", "pair-50")).toMatchObject({ opened: false, reason: "limit" });
  });

  it("registers, verifies and lists", async () => {
    const f = fake({
      "/streams": { status: 201, body: { registered: true, stream: { id: "stream-1", code: "FS-1" } } },
      "/streams/stream-1/verify": { status: 200, body: { verified: true, via: "code" } },
    });
    const c = createConsoleClient("http://crank", { fetchFn: f.fetchFn, now: () => 1, nonce: () => "n" });
    expect(await c.register(signer, { platformUrl: "https://kick.com/x", mint: "M1", coin: "$X" })).toMatchObject({ registered: true });
    expect(await c.verify("stream-1")).toEqual({ verified: true, via: "code" });
  });

  it("explains a Crank that cannot be reached", async () => {
    const c = createConsoleClient("http://crank", { fetchFn: (async () => { throw new Error("net"); }) as unknown as typeof fetch });
    await expect(c.open(signer, "s", "updown-5")).rejects.toThrow(/Crank/);
  });
});

it("lists a wallet's own Streams, and a synthetic entry as nobody's", () => {
  const own = { id: "a", platform: "kick", platformUrl: "https://kick.com/a", mint: "M", streamer: "WALLET", verified: false, ended: false };
  const catalog: ConsoleStream[] = [own, { ...own, id: "b", streamer: "OTHER" }, { id: "synthetic-M", synthetic: true, verified: false, ended: false, mint: "M", coin: "$M" }];
  expect(streamsOwnedBy(catalog, "WALLET")).toEqual([own]);
  expect(streamsOwnedBy(catalog, undefined)).toEqual([]);
});

it("reads the synthetic market accounts with the catalog, and none from an older service", async () => {
  const at = (body: unknown) => createConsoleClient("http://crank", { fetchFn: fake({ "/streams": { status: 200, body } }).fetchFn });
  expect(await at({ streams: [], syntheticMarkets: ["a"] }).catalog()).toEqual({ streams: [], syntheticMarkets: ["a"] });
  expect(await at({ streams: [] }).catalog()).toEqual({ streams: [], syntheticMarkets: [] });
});

it("looks a market up by id, and reports an unknown one as null", async () => {
  const found = { id: "synthetic-M", synthetic: true, markets: [] };
  const c = createConsoleClient("http://crank", { fetchFn: fake({ "/market/42": { status: 200, body: found }, "/market/43": { status: 404, body: { error: "Unknown market" } } }).fetchFn });
  expect(await c.market("42")).toEqual(found);
  expect(await c.market("43")).toBeNull();
});
