import { generateKeyPair, getAddressFromPublicKey, signBytes } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { buildOpenMessage, buildRegisterMessage, type OpenChoice, type OpenerResult, type StreamDeskConfig, StreamDesk } from "../src/streams.ts";

const NOW = 1_800_000_000;
const MINT = "BonkerMint1111111111111111111111111111111111";

async function wallet() {
  const kp = await generateKeyPair();
  const address = await getAddressFromPublicKey(kp.publicKey);
  const sign = async (text: string) => Buffer.from(await signBytes(kp.privateKey, new TextEncoder().encode(text))).toString("base64");
  return { address, sign };
}

type Env = {
  desk: StreamDesk;
  clock: { now: number };
  opened: { streamId: string; choice: OpenChoice }[];
  page: { text: string };
  pump: { creator: string | null };
  opener: { refuse?: string; fail?: boolean };
};

async function setup(over: Partial<StreamDeskConfig> = {}, allow?: string[]) {
  const w = await wallet();
  const clock = { now: NOW };
  const page = { text: "" };
  const pump = { creator: null as string | null };
  const opener: Env["opener"] = {};
  const opened: Env["opened"] = [];
  let n = 0;
  const desk = new StreamDesk({
    allowlist: new Set(allow ?? [w.address]),
    now: () => clock.now,
    newCode: () => `FS-${++n}ABCD`,
    fetchStreamText: async () => page.text,
    pumpCreator: async () => pump.creator,
    open: async (a): Promise<OpenerResult> => {
      if (opener.fail) throw new Error("rpc down");
      if (opener.refuse) return { offered: false, message: opener.refuse };
      opened.push({ streamId: a.stream.id, choice: a.choice });
      // a 5 min Up or down: Cutoff at +300, end Reading 30 s after
      const secs = a.choice === "updown-5" ? 300 : a.choice === "updown-15" ? 900 : 7200;
      return { offered: true, endPinnedAt: clock.now + secs + 30 };
    },
    ...over,
  });
  return { desk, clock, opened, page, pump, opener, w };
}

let seq = 0;
async function asked(e: Awaited<ReturnType<typeof setup>>, streamId: string, choice: OpenChoice, o: { nonce?: string; at?: number; wallet?: Awaited<ReturnType<typeof wallet>> } = {}) {
  const signer = o.wallet ?? e.w;
  const message = buildOpenMessage({ streamId, choice, nonce: o.nonce ?? `n${++seq}`, issuedAt: o.at ?? e.clock.now });
  return e.desk.request({ wallet: signer.address, message, signature: await signer.sign(message) });
}

async function verifiedStream(e: Awaited<ReturnType<typeof setup>>, url = "https://www.youtube.com/watch?v=abc") {
  const s = await e.desk.register({ platformUrl: url, mint: MINT, streamer: e.w.address });
  e.page.text = `Bonker live! ${s.code}`;
  await e.desk.verify(s.id);
  return s;
}

describe("registering and verifying a Stream", () => {
  it("only an allowlisted Streamer can register a Stream", async () => {
    const e = await setup();
    const other = await wallet();
    await expect(e.desk.register({ platformUrl: "https://www.twitch.tv/devcook", mint: MINT, streamer: other.address })).rejects.toThrow(/not on the Streamer allowlist/);
  });

  it("verifies when the one-time code is in the stream title or description", async () => {
    const e = await setup();
    const s = await e.desk.register({ platformUrl: "https://www.twitch.tv/devcook", mint: MINT, streamer: e.w.address });
    expect(s.verified).toBe(false);
    expect(await e.desk.verify(s.id)).toEqual({ verified: false, reason: "The code was not found in the stream title or description" });
    e.page.text = `title: Bonker day ${s.code} | description: none`;
    expect(await e.desk.verify(s.id)).toEqual({ verified: true, via: "code" });
    expect(e.desk.get(s.id)?.verified).toBe(true);
  });

  it("verifies a Pump.fun Stream at once when creatorAddress is the Streamer's wallet", async () => {
    const e = await setup();
    const s = await e.desk.register({ platformUrl: `https://pump.fun/coin/${MINT}`, mint: MINT, streamer: e.w.address });
    e.pump.creator = "SomeoneElse1111111111111111111111111111111";
    expect((await e.desk.verify(s.id)).verified).toBe(false);
    e.pump.creator = e.w.address;
    expect(await e.desk.verify(s.id)).toEqual({ verified: true, via: "pumpfun-creator" });
  });

  it("falls back to the code on Pump.fun when the undocumented API is down", async () => {
    const e = await setup({
      pumpCreator: async () => {
        throw new Error("cloudflare");
      },
    });
    const s = await e.desk.register({ platformUrl: `https://pump.fun/coin/${MINT}`, mint: MINT, streamer: e.w.address });
    e.page.text = s.code;
    expect(await e.desk.verify(s.id)).toEqual({ verified: true, via: "code" });
  });

  it("never matches a code on another Stream's page text", async () => {
    const e = await setup();
    const a = await e.desk.register({ platformUrl: "https://www.twitch.tv/a", mint: MINT, streamer: e.w.address });
    const b = await e.desk.register({ platformUrl: "https://www.twitch.tv/b", mint: MINT, streamer: e.w.address });
    e.page.text = a.code;
    expect((await e.desk.verify(b.id)).verified).toBe(false);
  });
});

describe("a signed request to open a market", () => {
  it("opens nothing on an unverified Stream", async () => {
    const e = await setup();
    const s = await e.desk.register({ platformUrl: "https://www.twitch.tv/devcook", mint: MINT, streamer: e.w.address });
    const r = await asked(e, s.id, "updown-5");
    expect(r).toEqual({ opened: false, reason: "unverified", message: "This Stream is not verified yet" });
    expect(e.opened).toEqual([]);
  });

  it("opens an Up or down on a verified Stream for its allowlisted Streamer", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    expect(await asked(e, s.id, "updown-15")).toMatchObject({ opened: true });
    expect(e.opened).toEqual([{ streamId: s.id, choice: "updown-15" }]);
  });

  it("refuses a signature that is not the Streamer's, or a message that was altered", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    const thief = await wallet();
    const message = buildOpenMessage({ streamId: s.id, choice: "updown-5", nonce: "x1", issuedAt: NOW });
    expect(await e.desk.request({ wallet: e.w.address, message, signature: await thief.sign(message) })).toMatchObject({ opened: false, reason: "bad-signature" });
    const sig = await e.w.sign(message);
    expect(await e.desk.request({ wallet: e.w.address, message: message.replace("updown-5", "updown-15"), signature: sig })).toMatchObject({ opened: false, reason: "bad-signature" });
    expect(e.opened).toEqual([]);
  });

  it("refuses a wallet that is not on the allowlist, even with a good signature", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    const stranger = await wallet();
    expect(await asked(e, s.id, "updown-5", { wallet: stranger })).toMatchObject({ opened: false, reason: "not-allowlisted" });
  });

  it("refuses an allowlisted wallet that is not this Stream's Streamer", async () => {
    const other = await wallet();
    const e = await setup();
    e.desk.allow(other.address);
    const s = await verifiedStream(e);
    expect(await asked(e, s.id, "updown-5", { wallet: other })).toMatchObject({ opened: false, reason: "not-your-stream" });
  });

  it("refuses a replayed or stale request", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    const message = buildOpenMessage({ streamId: s.id, choice: "pair-20", nonce: "once", issuedAt: NOW });
    const req = { wallet: e.w.address, message, signature: await e.w.sign(message) };
    expect(await e.desk.request(req)).toMatchObject({ opened: true });
    expect(await e.desk.request(req)).toMatchObject({ opened: false, reason: "replayed" });
    e.clock.now += 3600;
    expect(await asked(e, s.id, "updown-5", { at: NOW })).toMatchObject({ opened: false, reason: "stale" });
  });
});

describe("the per-Stream limit", () => {
  it("allows one Up or down and one pair at a time, not two of either", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    expect(await asked(e, s.id, "updown-5")).toMatchObject({ opened: true });
    expect(await asked(e, s.id, "updown-15")).toMatchObject({ opened: false, reason: "limit" });
    expect(await asked(e, s.id, "pair-20")).toMatchObject({ opened: true });
    expect(await asked(e, s.id, "pair-50")).toMatchObject({ opened: false, reason: "limit" });
    expect(e.opened.map(o => o.choice)).toEqual(["updown-5", "pair-20"]);
  });

  it("counts two simultaneous requests as one", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    const [a, b] = await Promise.all([asked(e, s.id, "updown-5"), asked(e, s.id, "updown-15")]);
    expect([a, b].filter(r => r.opened)).toHaveLength(1);
  });

  it("frees the slot once the market's end Reading has passed, not before", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    await asked(e, s.id, "updown-5");
    e.clock.now += 329;
    expect(await asked(e, s.id, "updown-5")).toMatchObject({ opened: false, reason: "limit" });
    e.clock.now += 2;
    expect(await asked(e, s.id, "updown-5")).toMatchObject({ opened: true });
  });

  it("frees the slot when the Crank refuses or fails, so the Streamer can try again", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    e.opener.refuse = "Not enough liquidity";
    expect(await asked(e, s.id, "pair-20")).toEqual({ opened: false, reason: "not-offered", message: "Not enough liquidity" });
    e.opener.refuse = undefined;
    e.opener.fail = true;
    expect(await asked(e, s.id, "pair-20")).toMatchObject({ opened: false, reason: "crank-error" });
    e.opener.fail = false;
    expect(await asked(e, s.id, "pair-20")).toMatchObject({ opened: true });
  });

  it("is per Stream: another Stream opens its own", async () => {
    const e = await setup();
    const a = await verifiedStream(e);
    const b = await verifiedStream(e, "https://www.twitch.tv/other");
    await asked(e, a.id, "updown-5");
    expect(await asked(e, b.id, "updown-5")).toMatchObject({ opened: true });
  });
});

describe("the Streamer picks the moment, never a single side", () => {
  it("accepts only the four menu choices: Up or down at 5 or 15 min, and the two mirrored pairs", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    for (const bad of ["above-120k", "pair-50-high", "updown-30", "yes", "pair-20\nSide: YES"]) {
      const message = buildOpenMessage({ streamId: s.id, choice: bad as OpenChoice, nonce: `n-${bad}`, issuedAt: NOW });
      expect(await e.desk.request({ wallet: e.w.address, message, signature: await e.w.sign(message) })).toMatchObject({ opened: false, reason: "bad-request" });
    }
    expect(e.opened).toEqual([]);
  });

  it("passes the opener no side, threshold or price: only the Stream and the menu choice", async () => {
    let seen: unknown;
    const e = await setup({
      open: async a => {
        seen = a;
        return { offered: true, endPinnedAt: NOW + 400 };
      },
    });
    const s = await verifiedStream(e);
    await asked(e, s.id, "pair-50");
    expect(Object.keys(seen as object).sort()).toEqual(["choice", "stream"]);
  });
});

describe("after a Stream ends", () => {
  it("leaves its markets running to their end time and keeps the slot busy until then", async () => {
    const e = await setup();
    const s = await verifiedStream(e);
    await asked(e, s.id, "updown-15");
    e.desk.streamEnded(s.id);
    expect(e.desk.openMarkets(s.id)).toHaveLength(1);
    expect(await asked(e, s.id, "pair-20")).toMatchObject({ opened: false, reason: "stream-ended" });
    e.clock.now += 500;
    expect(e.desk.openMarkets(s.id)).toHaveLength(1);
    e.clock.now += 500;
    expect(e.desk.openMarkets(s.id)).toHaveLength(0);
  });
});

describe("registering with a signed message", () => {
  const url = "https://www.twitch.tv/devcook";
  const reg = async (e: Awaited<ReturnType<typeof setup>>, o: { nonce?: string; wallet?: Awaited<ReturnType<typeof wallet>>; tamper?: boolean } = {}) => {
    const signer = o.wallet ?? e.w;
    const message = buildRegisterMessage({ platformUrl: url, mint: MINT, coin: "$BONKER", nonce: o.nonce ?? `r${++seq}`, issuedAt: e.clock.now });
    return e.desk.registerSigned({ wallet: signer.address, message: o.tamper ? message.replace("devcook", "other") : message, signature: await signer.sign(message) });
  };

  it("registers a Stream for the signing wallet and hands back its one-time code", async () => {
    const e = await setup();
    const r = await reg(e);
    expect(r).toMatchObject({ registered: true, stream: { platform: "twitch", mint: MINT, streamer: e.w.address, coin: "$BONKER", verified: false } });
  });

  it("refuses a bad signature, a stranger, a replay and a stale message", async () => {
    const e = await setup();
    expect(await reg(e, { tamper: true })).toMatchObject({ registered: false, reason: "bad-signature" });
    expect(await reg(e, { wallet: await wallet() })).toMatchObject({ registered: false, reason: "not-allowlisted" });
    await reg(e, { nonce: "same" });
    expect(await reg(e, { nonce: "same" })).toMatchObject({ registered: false, reason: "replayed" });
    e.clock.now += 3600;
    const message = buildRegisterMessage({ platformUrl: url, mint: MINT, coin: "$B", nonce: "late", issuedAt: NOW });
    expect(await e.desk.registerSigned({ wallet: e.w.address, message, signature: await e.w.sign(message) })).toMatchObject({ registered: false, reason: "stale" });
  });

  it("refuses a URL that is not one of the four platforms", async () => {
    const e = await setup();
    const message = buildRegisterMessage({ platformUrl: "https://evil.example/x", mint: MINT, coin: "$B", nonce: "u1", issuedAt: NOW });
    expect(await e.desk.registerSigned({ wallet: e.w.address, message, signature: await e.w.sign(message) })).toMatchObject({ registered: false, reason: "bad-request" });
  });
});
