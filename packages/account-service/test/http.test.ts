import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { historyFile, type History } from "../src/history.ts";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { AccountService } from "../src/account.ts";
import { privyVerifier } from "../src/privy.ts";
import { createAccountServer } from "../src/server.ts";
import { base58 } from "../src/siws.ts";
import { createMemoryStore } from "../src/store.ts";

let close: (() => void) | undefined;
afterEach(() => close?.());

async function boot() {
  const svc = new AccountService({ store: createMemoryStore(), domain: "game.example", secret: "s", secureCookie: false });
  const server = createAccountServer({ service: svc, allowedOrigin: "http://localhost:3100" });
  await new Promise<void>(r => server.listen(0, r));
  close = () => server.close();
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const post = (url: string, body: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }, body: JSON.stringify(body) });

describe("account HTTP", () => {
  it("answers a health check without a session, with the allowed origin in CORS", async () => {
    const base = await boot();
    const r = await fetch(`${base}/health`, { headers: { origin: "http://localhost:3100" } });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("access-control-allow-origin")).toBe("http://localhost:3100");
  });

  it("signs in a wallet, keeps the session, merges Follows and records an acknowledgement with the IP country", async () => {
    const base = await boot();
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const address = base58.encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32));

    const ch = (await (await post(`${base}/auth/challenge`, { address })).json()) as { message: string };
    const signature = Buffer.from(sign(null, Buffer.from(ch.message), privateKey)).toString("base64");
    const r = await post(`${base}/auth/wallet`, { address, message: ch.message, signature }, undefined, { "cf-ipcountry": "GB" });
    expect(r.status).toBe(200);
    const cookie = r.headers.get("set-cookie")!.split(";")[0];
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/);

    const merged = (await (await post(`${base}/follows/merge`, { follows: ["arsenal"] }, cookie)).json()) as { follows: string[] };
    expect(merged.follows).toEqual(["arsenal"]);
    const ack = await post(`${base}/acks`, { kind: "game" }, cookie, { "cf-ipcountry": "GB" });
    expect(await ack.json()).toEqual({ recorded: true });

    const me = (await (await fetch(`${base}/me`, { headers: { cookie } })).json()) as { wallet: string; via: string; follows: string[]; acks: { game: boolean; stream: boolean } };
    expect(me).toMatchObject({ wallet: address, via: "wallet", follows: ["arsenal"], acks: { game: true, stream: false } });
  });
  it("answers 401 without a session and 400 on a bad signature", async () => {
    const base = await boot();
    expect((await fetch(`${base}/me`)).status).toBe(401);
    expect((await post(`${base}/follows/merge`, { follows: [] })).status).toBe(401);
    expect((await post(`${base}/auth/wallet`, { address: "x", message: "m", signature: "s" })).status).toBe(400);
  });
});

it("carries a short link's first touch through wallet sign-in and keeps the attributed Streamer", async () => {
  const appOrigin = "http://localhost:3100";
  const first = { streamer: "first-streamer", marketId: "42" };
  const second = { streamer: "second-streamer", marketId: "43" };
  let now = 1_000_000;
  const service = new AccountService({ store: createMemoryStore(), domain: "game.example", secret: "s", secureCookie: false, now: () => now });
  const server = createAccountServer({
    service,
    allowedOrigin: appOrigin,
    findReferral: async id => id === first.marketId ? first : id === second.marketId ? second : null,
  });
  await new Promise<void>(r => server.listen(0, r));
  close = () => server.close();
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const visit = (id: string, cookie?: string) => fetch(`${base}/referral/${id}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const address = base58.encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
  const signIn = async (cookie: string) => {
    const { message } = (await (await post(`${base}/auth/challenge`, { address })).json()) as { message: string };
    const signature = sign(null, Buffer.from(message), privateKey).toString("base64");
    return post(`${base}/auth/wallet`, { address, message, signature }, cookie);
  };

  const hit = await visit(first.marketId);
  expect(hit.status).toBe(303);
  expect(hit.headers.get("location")).toBe(`${appOrigin}/m/42`);
  const touch = hit.headers.get("set-cookie")!;
  expect(touch).toMatch(/HttpOnly.*Max-Age=2592000/);
  const cookie = touch.split(";")[0];
  now += 1000;
  expect((await visit(second.marketId, cookie)).headers.get("set-cookie")).toBeNull();
  expect((await signIn(`${cookie}invalid`)).status).toBe(200);
  expect(service.attributionForWallet(address)).toBeNull();
  expect((await signIn(cookie)).status).toBe(200);
  expect(service.attributionForWallet(address)).toEqual({ ...first, touchedAt: 1_000_000 });
  const later = (await visit(second.marketId)).headers.get("set-cookie")!.split(";")[0];
  expect((await signIn(later)).status).toBe(200);
  expect(service.attributionForWallet(address)).toEqual({ ...first, touchedAt: 1_000_000 });
});

describe("privyVerifier", () => {
  const client = (accounts: Array<{ type: string; chain_type?: string; wallet_client_type?: string; address?: string }>) => ({
    utils: () => ({
      auth: () => ({
        verifyAccessToken: async (accessToken: string) => {
          if (accessToken !== "good") throw new Error("bad");
          return { user_id: "did:privy:1" };
        },
      }),
    }),
    users: () => ({
      _get: async (userId: string) => {
        expect(userId).toBe("did:privy:1");
        return { linked_accounts: accounts };
      },
    }),
  });
  it("returns the user and their one embedded Solana wallet", async () => {
    const v = privyVerifier(client([
      { type: "email" },
      { type: "wallet", chain_type: "ethereum", address: "0xabc", wallet_client_type: "privy" },
      { type: "wallet", chain_type: "solana", address: "EXTERNAL", wallet_client_type: "phantom" },
      { type: "wallet", chain_type: "solana", address: "SOL1", wallet_client_type: "privy" },
    ]));
    expect(await v("good")).toEqual({ userId: "did:privy:1", address: "SOL1" });
  });
  it("fails when there is no embedded Solana wallet yet or the token is bad", async () => {
    await expect(privyVerifier(client([{ type: "email" }]))("good")).rejects.toThrow(/wallet/i);
    await expect(privyVerifier(client([]))("bad")).rejects.toThrow();
  });
});

describe("alerts over HTTP", () => {
  it("needs a session, starts off, and saves what the Trader sets", async () => {
    const base = await boot();
    expect((await fetch(`${base}/alerts`)).status).toBe(401);
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const address = base58.encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
    const ch = (await (await post(`${base}/auth/challenge`, { address })).json()) as { message: string };
    const signature = Buffer.from(sign(null, Buffer.from(ch.message), privateKey)).toString("base64");
    const cookie = (await post(`${base}/auth/wallet`, { address, message: ch.message, signature })).headers.get("set-cookie")!.split(";")[0];
    const get = async () => (await fetch(`${base}/alerts`, { headers: { cookie } })).json();
    expect(await get()).toEqual({ settle: false, prices: [] });
    const put = await fetch(`${base}/alerts`, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ settle: true, prices: [] }) });
    expect(put.status).toBe(200);
    expect(await get()).toEqual({ settle: true, prices: [] });
    const bad = await fetch(`${base}/alerts`, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ settle: true, prices: [{ id: "x", kind: "game", targetId: "g", result: "home", cents: 500, dir: "above" }] }) });
    expect(bad.status).toBe(400);
  });
});

it("shares the last completed UTC game day using anonymous settled positions and weighted returns", async () => {
  const now = Date.parse("2026-12-09T06:00:00Z");
  let clock = now - 1;
  const before = Date.parse("2026-12-08T06:00:00Z");
  const positions: History["positions"] = [
    { id: "settlement-1", wallet: "trader", title: "Arsenal v Chelsea", collateral: "game", outcome: "won", settledAt: before, cost: 100, payout: 150 },
    { id: "settlement-2", wallet: "trader", title: "Inter v Milan", collateral: "game", outcome: "lost", settledAt: now - 1, cost: 300, payout: 0 },
    { id: "settlement-3", wallet: "trader", title: "COIN up", collateral: "demo", outcome: "split", settledAt: now - 1, cost: 100, payout: 125 },
    { id: "settlement-4", wallet: "trader", title: "Next game day", collateral: "game", outcome: "refund", settledAt: now, cost: 100, payout: 100 },
    { id: "settlement-5", wallet: "other", title: "Other wallet", collateral: "game", outcome: "lost", settledAt: before, cost: 100, payout: 0 },
  ];
  const store = createMemoryStore();
  const service = new AccountService({
    store, domain: "game.example", secret: "s", now: () => clock,
    privy: async () => ({ userId: "user", address: "trader" }),
    history: async () => ({ from: before, through: now, positions: [...positions, positions[0]], fills: [] }),
  });
  const server = createAccountServer({ service });
  await new Promise<void>(r => server.listen(0, r));
  close = () => server.close();
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  expect((await fetch(`${base}/recap`)).status).toBe(401);
  const cookie = (await post(`${base}/auth/privy`, { accessToken: "yes" })).headers.get("set-cookie")!.split(";")[0];
  expect((await fetch(`${base}/recap?wallet=other`, { headers: { cookie } })).status).toBe(403);
  expect(await (await fetch(`${base}/recap?wallet=trader`, { headers: { cookie } })).json()).toEqual({
    status: "unavailable", date: "2026-12-07",
  });
  clock = now;
  const own = await fetch(`${base}/recap?wallet=trader`, { headers: { cookie } });
  expect(await own.json()).toEqual({
    status: "ready",
    recap: {
      date: "2026-12-08",
      positions: [
        { title: "Arsenal v Chelsea", collateral: "game", outcome: "won", returnPercent: "50" },
        { title: "Inter v Milan", collateral: "game", outcome: "lost", returnPercent: "-100" },
        { title: "COIN up", collateral: "demo", outcome: "split", returnPercent: "25" },
      ],
      returns: { game: "-63", demo: "25" },
    },
  });
  const shared = await post(`${base}/recap/share`, { date: "2026-12-08", wallet: "trader" }, cookie);
  expect(shared.status).toBe(201);
  const { id } = await shared.json() as { id: string };
  expect(id).toMatch(/^2026-12-08\.[a-f0-9]{48}$/);
  expect((await fetch(`${base}/recap/share/2026-12-07.${id.split(".")[1]}`)).status).toBe(404);
  const publicResponse = await fetch(`${base}/recap/share/${id}`);
  expect(publicResponse.status).toBe(200);
  expect(await publicResponse.json()).toEqual((await (await fetch(`${base}/recap?wallet=trader`, { headers: { cookie } })).json() as { recap: unknown }).recap);
});

it("returns only the signed-in Streamer's first-touch aggregates through the confirmed history cutoff", async () => {
  const dir = await mkdtemp(join(tmpdir(), "flashstep-history-"));
  try {
    const wallets = [2, 3, 4, 5].map(seed => base58.encode(Buffer.alloc(32, seed)));
    const [streamer, other, first, second] = wallets;
    const at = Date.parse("2026-12-08T07:00:00Z");
    const end = at + 2000;
    const path = join(dir, "index.json");
    const file = {
      from: at - 100,
      through: end,
      positions: [],
      fills: [
        { id: "fill:0", wallet: first, collateral: "game", filledAt: at - 1, turnover: 7000000 },
        { id: "fill:1", wallet: first, collateral: "game", filledAt: at, turnover: 2500000 },
        { id: "fill:1", wallet: first, collateral: "game", filledAt: at, turnover: 2500000 },
        { id: "fill:2", wallet: second, collateral: "demo", filledAt: at + 50, turnover: 1250000 },
        { id: "fill:3", wallet: other, collateral: "game", filledAt: at, turnover: 8000000 },
      ],
    };
    await writeFile(path, JSON.stringify(file));
    let now = at;
    const service = new AccountService({
      store: createMemoryStore(), domain: "game.example", secret: "s", now: () => now,
      privy: async address => ({ userId: address, address }),
      history: historyFile(path),
    });
    const server = createAccountServer({
      service, allowedOrigin: "http://localhost:3100",
      findReferral: async marketId => ({ streamer: marketId === "3" ? other : streamer, marketId }),
    });
    await new Promise<void>(r => server.listen(0, r));
    close = () => server.close();
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const signIn = async (wallet: string, marketId?: string) => {
      const referral = marketId ? await fetch(`${base}/referral/${marketId}`, { redirect: "manual" }) : null;
      return (await post(`${base}/auth/privy`, { accessToken: wallet }, referral?.headers.get("set-cookie")?.split(";")[0]))
        .headers.get("set-cookie")!.split(";")[0];
    };
    await signIn(first, "1");
    await signIn(first, "3");
    await signIn(second, "2");
    const cookie = await signIn(streamer);
    const otherCookie = await signIn(other);
    now = end;
    const read = (wallet: string, signed?: string) =>
      fetch(`${base}/streamer/attribution?wallet=${wallet}`, { headers: signed ? { cookie: signed } : {} });
    expect((await read(streamer)).status).toBe(401);
    expect((await read(streamer, otherCookie)).status).toBe(403);
    expect(await (await read(streamer, cookie)).json()).toEqual({
      traders: 2, volume: { game: "2.5", demo: "1.25", through: end },
    });
    expect(await (await read(other, otherCookie)).json()).toEqual({
      traders: 0, volume: { game: "0", demo: "0", through: end },
    });
    await writeFile(path, JSON.stringify({ ...file, from: at + 1, fills: [] }));
    expect(await (await read(streamer, cookie)).json()).toEqual({ traders: 2, volume: null });
    await writeFile(path, JSON.stringify({ ...file, fills: [...file.fills, { ...file.fills[1], turnover: 2 }] }));
    expect(await (await read(streamer, cookie)).json()).toEqual({ traders: 2, volume: null });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
