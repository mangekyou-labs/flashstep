import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SlateConfig, TeamRegistry } from "../src/config.ts";
import { JupiterClient } from "../src/jupiter.ts";
import type { Eligibility } from "../src/orders.ts";
import { SlateService } from "../src/service.ts";
import { ev, FakeJupiter } from "./fake-jupiter.ts";

const T0 = 1_796_724_000;
const WALLET = "7YttLkHDoNj9wyDur5pM1ejNaAvT9X4eqaYcHQqtj2G5";
const KEY = "jup_SECRET_KEY_123";
const config: SlateConfig = {
  leagues: [{ slug: "epl", name: "Premier League" }],
  volumeFloorUsd: 10_000,
  gameDayStartUtcHour: 6,
  cadenceSecs: { live: 5, upcoming: 30, list: 300 },
  requestTimeoutMs: 200,
  listMaxPages: 10,
  heldTtlSecs: 120,
  sseKeepaliveSecs: 5,
};
const registry: TeamRegistry = { teams: [] };

let fake: FakeJupiter;
let svc: SlateService;
let t: number;
let elig: Eligibility | null;
let port: number;

beforeEach(async () => {
  fake = new FakeJupiter();
  await fake.start();
  t = T0;
  elig = { wallet: WALLET, via: "wallet", ofac: false, gameAck: true };
  svc = new SlateService({
    jupiter: new JupiterClient({ baseUrl: fake.url, timeoutMs: 200 }),
    config,
    registry,
    clock: () => t * 1000,
    allowedOrigin: "http://app.test",
    orders: { baseUrl: fake.url, apiKey: KEY, eligibility: async () => elig },
  });
  fake.events = [ev({ id: "g1", slug: "epl", home: "Arsenal", away: "Chelsea", beginAt: T0 + 3600, prices: [64, 23, 15] })];
  port = await svc.listen(0);
  await svc.tick();
});
afterEach(async () => {
  await svc.close();
  await fake.stop();
});

const post = (path: string, body: unknown, country = "CH") =>
  fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json", "cf-ipcountry": country, cookie: "fs_session=x" }, body: JSON.stringify(body) });
const buy = (over: Record<string, unknown> = {}, country = "CH") =>
  post("/game/orders", { kind: "buy", marketId: "POLY-g1-0", isYes: true, usd: 10, expectedPriceCents: 64, ...over }, country);

describe("building a Game buy", () => {
  it("builds for a Full-tier Trader with a declaration, owned by the session wallet, USDC, key kept server-side", async () => {
    const r = await buy({ ownerPubkey: "SomeoneElse1111111111111111111111111111111" });
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text).transaction).toBeTruthy();
    expect(fake.built).toHaveLength(1);
    expect(fake.built[0]).toMatchObject({
      path: "/orders",
      apiKey: KEY,
      body: { ownerPubkey: WALLET, marketId: "POLY-g1-0", isYes: true, isBuy: true, depositAmount: "10000000", depositMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
    });
  });

  it("builds no order for read-only, Nothing, an OFAC hit, a missing declaration or no session", async () => {
    expect((await buy({}, "US")).status).toBe(403);
    expect((await buy({}, "KP")).status).toBe(403);
    expect((await buy({}, "XX")).status).toBe(403); // unknown country is read-only
    elig = { wallet: WALLET, via: "wallet", ofac: true, gameAck: true };
    const hit = await buy();
    expect(hit.status).toBe(403);
    expect(((await hit.json()) as { reason: string }).reason).toBe("wallet");
    elig = { wallet: WALLET, via: "wallet", ofac: false, gameAck: false };
    const noAck = await buy();
    expect(noAck.status).toBe(403);
    expect(((await noAck.json()) as { reason: string }).reason).toBe("declaration");
    elig = null;
    expect((await buy()).status).toBe(401);
    expect(fake.built).toHaveLength(0);
    expect(fake.calls.filter(c => c.startsWith("/markets"))).toHaveLength(0);
  });

  it("refuses a buy when the cached price is older than 30 s, and allows it at 30 s", async () => {
    t += 31;
    const old = await buy();
    expect(old.status).toBe(409);
    expect(((await old.json()) as { reason: string }).reason).toBe("stale");
    expect(fake.built).toHaveLength(0);
    t = T0 + 30;
    expect((await buy()).status).toBe(200);
  });

  it("re-quotes from Jupiter at build time and refuses a price that moved past 2%", async () => {
    fake.quotes["POLY-g1-0"] = { buyYesPriceUsd: 660_000 }; // 66c vs 64c shown: +3.1%
    const r = await buy();
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ reason: "moved", priceCents: 66 });
    expect(fake.built).toHaveLength(0);
    fake.quotes["POLY-g1-0"] = { buyYesPriceUsd: 649_000 }; // +1.4%: inside 2%
    expect((await buy()).status).toBe(200);
  });

  it("quotes the NO side from the NO price", async () => {
    fake.quotes["POLY-g1-0"] = { buyYesPriceUsd: 640_000, buyNoPriceUsd: 400_000 };
    expect((await buy({ isYes: false, expectedPriceCents: 36 })).status).toBe(409);
    expect((await buy({ isYes: false, expectedPriceCents: 40 })).status).toBe(200);
  });

  it("refuses a market that is not open or not on the Slate", async () => {
    fake.quotes["POLY-g1-0"] = { status: "closed" };
    expect((await buy()).status).toBe(409);
    expect((await buy({ marketId: "POLY-nope-0" })).status).toBe(404);
    expect(fake.built).toHaveLength(0);
  });

  it("enforces Jupiter's $5 minimum and a $500 cap on email wallets only", async () => {
    expect((await buy({ usd: 4.99 })).status).toBe(400);
    expect((await buy({ usd: 500.01 })).status).toBe(200); // wallet sign-in: no cap here
    elig = { wallet: WALLET, via: "email", ofac: false, gameAck: true };
    expect((await buy({ usd: 500.01 })).status).toBe(403);
    expect((await buy({ usd: 500 })).status).toBe(200);
  });
});

describe("selling and executing", () => {
  it("builds a sell only for a position the session wallet owns, and only at Full", async () => {
    fake.positions[WALLET] = [{ pubkey: "PosMinezzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", ownerPubkey: WALLET }];
    expect((await post("/game/orders", { kind: "sell", positionPubkey: "PosAnotherrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr" })).status).toBe(404);
    expect((await post("/game/orders", { kind: "sell", positionPubkey: "PosMinezzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }, "US")).status).toBe(403);
    expect(fake.built).toHaveLength(0);
    const ok = await post("/game/orders", { kind: "sell", positionPubkey: "PosMinezzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" });
    expect(ok.status).toBe(200);
    expect(fake.built[0]).toMatchObject({ method: "DELETE", path: "/positions/PosMinezzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", apiKey: KEY, body: { ownerPubkey: WALLET } });
  });

  it("forwards a signed order to Jupiter only through the same gate", async () => {
    const body = { signedTransaction: "c2lnbmVk", context: { ownerPubkey: WALLET } };
    expect((await post("/game/execute", body, "US")).status).toBe(403);
    elig = { wallet: WALLET, via: "wallet", ofac: true, gameAck: true };
    expect((await post("/game/execute", body)).status).toBe(403);
    expect(fake.built).toHaveLength(0);
    elig = { wallet: WALLET, via: "wallet", ofac: false, gameAck: true };
    const r = await post("/game/execute", body);
    expect(await r.json()).toMatchObject({ status: "Success" });
    expect(fake.built[0]).toMatchObject({ path: "/execute", apiKey: KEY, body });
  });

  it("refuses to execute a transaction whose context names another owner", async () => {
    expect((await post("/game/execute", { signedTransaction: "x", context: { ownerPubkey: "Other" } })).status).toBe(403);
    expect(fake.built).toHaveLength(0);
  });
});

describe("claiming", () => {
  const PK = "PosMinezzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz";
  beforeEach(() => {
    fake.positions[WALLET] = [{ pubkey: PK, ownerPubkey: WALLET }];
  });

  it("builds a claim for a position the session wallet owns, with the key kept server-side", async () => {
    const r = await post("/game/orders", { kind: "claim", positionPubkey: PK });
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text).transaction).toBeTruthy();
    expect(fake.built[0]).toMatchObject({ method: "POST", path: `/positions/${PK}/claim`, apiKey: KEY, body: { ownerPubkey: WALLET } });
  });

  it("refuses a position that isn't the wallet's, and anything below Full, without calling Jupiter", async () => {
    expect((await post("/game/orders", { kind: "claim", positionPubkey: "PosAnotherrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr" })).status).toBe(404);
    expect((await post("/game/orders", { kind: "claim", positionPubkey: PK }, "US")).status).toBe(403);
    elig = { wallet: WALLET, via: "wallet", ofac: true, gameAck: true };
    expect((await post("/game/orders", { kind: "claim", positionPubkey: PK })).status).toBe(403);
    elig = null;
    expect((await post("/game/orders", { kind: "claim", positionPubkey: PK })).status).toBe(401);
    expect(fake.built).toHaveLength(0);
  });

  it("passes Jupiter's 'not settled yet' through as a 409 the screen can show", async () => {
    fake.claimBody[PK] = { status: 400, json: { error: "Market not settled yet" } };
    const r = await post("/game/orders", { kind: "claim", positionPubkey: PK });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ reason: "not-settled" });
  });

  it("passes a 'no claim required' answer through with no transaction", async () => {
    fake.claimBody[PK] = { json: { message: "No claim required for this position" } };
    const r = await post("/game/orders", { kind: "claim", positionPubkey: PK });
    expect(r.status).toBe(200);
    expect((await r.json()) as object).not.toHaveProperty("transaction");
  });
});

describe("positions through the proxy", () => {
  const get = (country: string, owner = WALLET) => fetch(`http://127.0.0.1:${port}/game/positions?ownerPubkey=${owner}`, { headers: { "cf-ipcountry": country } });
  it("serves held positions in every tier but Nothing, without the key", async () => {
    fake.positions[WALLET] = [{ pubkey: "p1", marketId: "POLY-g1-0", isYes: true, contractsDecimal: "12.5" }];
    for (const c of ["CH", "US"]) {
      const r = await get(c);
      expect(r.status).toBe(200);
      const text = await r.text();
      expect(text).not.toContain(KEY);
      expect(JSON.parse(text).data).toHaveLength(1);
    }
    expect((await get("KP")).status).toBe(403);
    expect((await get("CH", "not-a-key")).status).toBe(400);
  });
});
