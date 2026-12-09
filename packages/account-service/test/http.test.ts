import { generateKeyPairSync, sign } from "node:crypto";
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
  const client = (accounts: Array<Record<string, unknown>>) => ({
    utils: () => ({ auth: () => ({ verifyAccessToken: async ({ access_token }: { access_token: string }) => { if (access_token !== "good") throw new Error("bad"); return { userId: "did:privy:1" }; } }) }),
    users: () => ({ _get: async () => ({ linked_accounts: accounts }) }),
  });
  it("returns the user and their one embedded Solana wallet", async () => {
    const v = privyVerifier(client([{ type: "email" }, { type: "wallet", chain_type: "ethereum", address: "0xabc", wallet_client_type: "privy" }, { type: "wallet", chain_type: "solana", address: "SOL1", wallet_client_type: "privy" }]));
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
