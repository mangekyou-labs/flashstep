import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AccountService, type PrivyVerifier } from "../src/account.ts";
import { base58 } from "../src/siws.ts";
import { createMemoryStore } from "../src/store.ts";

const DAY = 86_400_000;

function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const address = base58.encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
  return { address, sign: (text: string) => Buffer.from(sign(null, Buffer.from(text), privateKey)).toString("base64") };
}

function setup(privy?: PrivyVerifier) {
  let t = Date.UTC(2026, 11, 9);
  let n = 0;
  const store = createMemoryStore();
  const svc = new AccountService({ store, domain: "game.example", secret: "s3cret", now: () => t, nonce: () => `nonce${++n}`, privy });
  return { svc, store, advance: (ms: number) => (t += ms), clock: () => t };
}

async function signInWith(svc: AccountService, w: ReturnType<typeof wallet>, country = "GB") {
  const c = svc.challenge(w.address);
  return svc.signInWithWallet({ address: w.address, message: c.message, signature: w.sign(c.message), country });
}

describe("sign in with a wallet", () => {
  it("issues an httpOnly 30-day session for the owner of the address", async () => {
    const { svc } = setup();
    const w = wallet();
    const r = await signInWith(svc, w);
    expect(r.account.wallet).toBe(w.address);
    expect(r.setCookie).toMatch(/HttpOnly/);
    expect(r.setCookie).toMatch(/Max-Age=2592000/);
    expect(r.setCookie).toMatch(/SameSite=Lax/);
  });
  it("accepts a solana:signIn text the wallet formatted itself, if it carries the nonce and address", async () => {
    const { svc } = setup();
    const w = wallet();
    const c = svc.challenge(w.address);
    const walletText = `${c.message}\nVersion: 1`;
    const r = await svc.signInWithWallet({ address: w.address, message: walletText, signature: w.sign(walletText), country: "GB" });
    expect(r.account.wallet).toBe(w.address);
  });
  it("refuses a signature from another key, a replayed nonce and an expired challenge", async () => {
    const { svc, advance } = setup();
    const a = wallet();
    const b = wallet();
    const c = svc.challenge(a.address);
    await expect(svc.signInWithWallet({ address: a.address, message: c.message, signature: b.sign(c.message), country: "GB" })).rejects.toThrow(/signature/i);
    const ok = svc.challenge(a.address);
    await svc.signInWithWallet({ address: a.address, message: ok.message, signature: a.sign(ok.message), country: "GB" });
    await expect(svc.signInWithWallet({ address: a.address, message: ok.message, signature: a.sign(ok.message), country: "GB" })).rejects.toThrow(/challenge/i);
    const late = svc.challenge(a.address);
    advance(6 * 60_000);
    await expect(svc.signInWithWallet({ address: a.address, message: late.message, signature: a.sign(late.message), country: "GB" })).rejects.toThrow(/challenge/i);
  });
  it("refuses a message for a different address than the one claimed", async () => {
    const { svc } = setup();
    const a = wallet();
    const b = wallet();
    const c = svc.challenge(a.address);
    await expect(svc.signInWithWallet({ address: b.address, message: c.message, signature: b.sign(c.message), country: "GB" })).rejects.toThrow(/challenge/i);
  });
});

describe("the session", () => {
  it("rolls: each use pushes expiry 30 days on, and an idle 30 days ends it", async () => {
    const { svc, advance } = setup();
    const r = await signInWith(svc, wallet());
    const cookie = r.setCookie.split(";")[0];
    advance(20 * DAY);
    const again = svc.session(cookie);
    expect(again?.setCookie).toMatch(/Max-Age=2592000/);
    advance(20 * DAY); // 40 days after sign-in, 20 after last use
    expect(svc.session(cookie)).not.toBeNull();
    advance(31 * DAY);
    expect(svc.session(cookie)).toBeNull();
  });
  it("rejects a cookie with a forged signature, and sign-out ends it", async () => {
    const { svc } = setup();
    const r = await signInWith(svc, wallet());
    const cookie = r.setCookie.split(";")[0];
    expect(svc.session(cookie.slice(0, -2) + "xx")).toBeNull();
    svc.signOut(cookie);
    expect(svc.session(cookie)).toBeNull();
  });
});

describe("email accounts through Privy", () => {
  const verifier: PrivyVerifier = async token => {
    const [userId, address] = token.split("|");
    return { userId, address };
  };
  it("returns the same account, wallet and Follows for the same email on a new device", async () => {
    const { svc } = setup(verifier);
    const first = await svc.signInWithPrivy({ accessToken: "did:privy:1|WALLET1", country: "GB" });
    svc.mergeFollows(first.account.id, ["arsenal", "Premier League"]);
    const second = await svc.signInWithPrivy({ accessToken: "did:privy:1|WALLET1", country: "GB" });
    expect(second.account.id).toBe(first.account.id);
    expect(svc.session(second.setCookie.split(";")[0])?.account.follows).toEqual(["arsenal", "Premier League"]);
  });
  it("keeps one wallet per Trader", async () => {
    const { svc } = setup(verifier);
    await svc.signInWithPrivy({ accessToken: "did:privy:1|WALLET1", country: "GB" });
    await expect(svc.signInWithPrivy({ accessToken: "did:privy:1|WALLET2", country: "GB" })).rejects.toThrow(/one wallet/i);
  });
  it("refuses a token the verifier rejects", async () => {
    const { svc } = setup(async () => {
      throw new Error("bad token");
    });
    await expect(svc.signInWithPrivy({ accessToken: "x", country: "GB" })).rejects.toThrow(/token/i);
  });
});

describe("Follows merge", () => {
  it("unions local Follows into the account without duplicates, keeping account order first", async () => {
    const { svc } = setup();
    const r = await signInWith(svc, wallet());
    svc.mergeFollows(r.account.id, ["arsenal", "chelsea"]);
    expect(svc.mergeFollows(r.account.id, ["chelsea", "Premier League", "arsenal"])).toEqual(["arsenal", "chelsea", "Premier League"]);
  });
});

describe("setFollows", () => {
  it("replaces the list, so an unfollow sticks across devices", async () => {
    const { svc } = setup();
    const r = await signInWith(svc, wallet());
    svc.mergeFollows(r.account.id, ["arsenal", "chelsea"]);
    expect(svc.setFollows(r.account.id, ["chelsea", "chelsea", "Premier League"])).toEqual(["chelsea", "Premier League"]);
  });
});

describe("acknowledgements", () => {
  it("are stored once per wallet and kind with timestamp and IP country", async () => {
    const { svc, store, clock, advance } = setup();
    const w = wallet();
    const r = await signInWith(svc, w, "GB");
    const t0 = clock();
    expect(svc.acknowledge(r.account.id, "stream", "GB")).toEqual({ recorded: true });
    advance(1000);
    expect(svc.acknowledge(r.account.id, "stream", "FR")).toEqual({ recorded: false });
    expect(svc.acknowledge(r.account.id, "game", "GB")).toEqual({ recorded: true });
    expect(store.data.acks).toEqual([
      { wallet: w.address, kind: "stream", at: t0, country: "GB" },
      { wallet: w.address, kind: "game", at: t0 + 1000, country: "GB" },
    ]);
    expect(svc.acksFor(r.account.id)).toEqual({ stream: true, game: true });
  });
});

describe("OFAC screening at sign-in", () => {
  it("flags a listed wallet silently: sign-in works, Games eligibility says no", async () => {
    const w = wallet();
    const store = createMemoryStore();
    const svc = new AccountService({ store, domain: "game.example", secret: "s", sanctioned: a => a === w.address });
    const r = await signInWith(svc, w);
    expect(r.account.wallet).toBe(w.address);
    expect(svc.eligibility(r.account.id)).toMatchObject({ wallet: w.address, ofac: true });
  });
  it("re-screens on every sign-in, so a list update reaches a returning wallet", async () => {
    const w = wallet();
    let listed = false;
    const svc = new AccountService({ store: createMemoryStore(), domain: "game.example", secret: "s", sanctioned: () => listed });
    const first = await signInWith(svc, w);
    expect(svc.eligibility(first.account.id).ofac).toBe(false);
    listed = true;
    const again = await signInWith(svc, w);
    expect(svc.eligibility(again.account.id).ofac).toBe(true);
  });
  it("reports the Game self-declaration and how the wallet signed in", async () => {
    const { svc } = setup();
    const w = wallet();
    const r = await signInWith(svc, w);
    expect(svc.eligibility(r.account.id)).toEqual({ wallet: w.address, via: "wallet", ofac: false, gameAck: false });
    svc.acknowledge(r.account.id, "game", "GB");
    expect(svc.eligibility(r.account.id).gameAck).toBe(true);
  });
});

describe("session cookie domain", () => {
  it("can be scoped to the parent domain so the order proxy sees the session", async () => {
    const w = wallet();
    const svc = new AccountService({ store: createMemoryStore(), domain: "game.example", secret: "s", cookieDomain: "example.com" });
    expect((await signInWith(svc, w)).setCookie).toMatch(/; Domain=example\.com/);
  });
});

describe("alert settings", () => {
  it("are off for a new Trader and kept per Trader", async () => {
    const { svc } = setup();
    const a = await signInWith(svc, wallet());
    const b = await signInWith(svc, wallet());
    expect(svc.alerts(a.account.id)).toEqual({ settle: false, prices: [] });
    const rule = { id: "r1", kind: "game", targetId: "g1", result: "home", cents: 60, dir: "above" } as const;
    svc.setAlerts(a.account.id, { settle: true, prices: [rule] });
    expect(svc.alerts(a.account.id)).toEqual({ settle: true, prices: [rule] });
    expect(svc.alerts(b.account.id)).toEqual({ settle: false, prices: [] });
  });
  it("refuse a price outside 1 to 99 cents, an unknown direction and more than 20 rules", async () => {
    const { svc } = setup();
    const a = await signInWith(svc, wallet());
    const ok = { id: "r", kind: "market", targetId: "m1", side: "YES", cents: 50, dir: "below" };
    expect(() => svc.setAlerts(a.account.id, { settle: false, prices: [{ ...ok, cents: 0 }] })).toThrow(/cents/);
    expect(() => svc.setAlerts(a.account.id, { settle: false, prices: [{ ...ok, cents: 100 }] })).toThrow(/cents/);
    expect(() => svc.setAlerts(a.account.id, { settle: false, prices: [{ ...ok, dir: "sideways" }] })).toThrow(/direction/);
    expect(() => svc.setAlerts(a.account.id, { settle: false, prices: Array.from({ length: 21 }, (_, i) => ({ ...ok, id: `r${i}` })) })).toThrow(/20/);
    expect(svc.alerts(a.account.id)).toEqual({ settle: false, prices: [] });
  });
  it("survive a new sign-in", async () => {
    const { svc } = setup();
    const w = wallet();
    const first = await signInWith(svc, w);
    svc.setAlerts(first.account.id, { settle: true, prices: [] });
    const again = await signInWith(svc, w);
    expect(svc.alerts(again.account.id).settle).toBe(true);
  });
});
