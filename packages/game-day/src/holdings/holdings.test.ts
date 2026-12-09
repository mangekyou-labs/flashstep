import { describe, expect, it } from "vitest";
import { creatorFromCurve, readHoldings } from "./holdings";

const STREAMER = "StreamerWallet11111111111111111111111111111";
const CREATOR = "CreatorWallet111111111111111111111111111111";
const MINT = "CoinMint11111111111111111111111111111111111";

/** A fake mainnet JSON-RPC: balances are base units, per owner, read at call time. */
function rpc(state: { supply: bigint; balances: Record<string, bigint[]>; fail?: Set<string> }) {
  const calls: string[] = [];
  const fetchFn = (async (_url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body);
    calls.push(method);
    if (state.fail?.has(method)) throw new Error("rpc down");
    if (method === "getTokenSupply") return json({ value: { amount: String(state.supply), decimals: 6 } });
    if (method === "getTokenAccountsByOwner") {
      const accounts = (state.balances[params[0]] ?? []).map(b => ({ account: { data: { parsed: { info: { tokenAmount: { amount: String(b) } } } } } }));
      return json({ value: accounts });
    }
    throw new Error(`unexpected ${method}`);
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}
const json = (result: unknown) => ({ json: async () => ({ result }) });

describe("Streamer and creator holdings", () => {
  it("reads each wallet's share of supply live, summing its token accounts", async () => {
    const r = rpc({ supply: 1_000_000_000n, balances: { [STREAMER]: [30_000_000n, 12_000_000n], [CREATOR]: [90_000_000n] } });
    const h = await readHoldings({ rpcUrl: "x", mint: MINT, streamer: STREAMER, creator: CREATOR, fetchFn: r.fetchFn });
    expect(h).toEqual({ streamerPct: 4.2, creatorPct: 9, knownWalletsOnly: true });
  });

  it("raises no badge under 5% on both wallets", async () => {
    const r = rpc({ supply: 1_000_000_000n, balances: { [STREAMER]: [49_999_999n], [CREATOR]: [1n] } });
    expect((await readHoldings({ rpcUrl: "x", mint: MINT, streamer: STREAMER, creator: CREATOR, fetchFn: r.fetchFn }))?.knownWalletsOnly).toBe(false);
  });

  it("badges at exactly 5% on either wallet", async () => {
    const r = rpc({ supply: 1_000_000_000n, balances: { [STREAMER]: [50_000_000n], [CREATOR]: [] } });
    expect((await readHoldings({ rpcUrl: "x", mint: MINT, streamer: STREAMER, creator: CREATOR, fetchFn: r.fetchFn }))?.knownWalletsOnly).toBe(true);
  });

  it("counts the Streamer's wallet once when it is also the creator", async () => {
    const r = rpc({ supply: 1_000_000_000n, balances: { [STREAMER]: [100_000_000n] } });
    const h = await readHoldings({ rpcUrl: "x", mint: MINT, streamer: STREAMER, creator: STREAMER, fetchFn: r.fetchFn });
    expect(h).toEqual({ streamerPct: 10, creatorPct: 10, knownWalletsOnly: true });
    expect(r.calls.filter(c => c === "getTokenAccountsByOwner")).toHaveLength(1);
  });

  it("returns null rather than a guess when the RPC fails or supply is zero", async () => {
    const down = rpc({ supply: 1n, balances: {}, fail: new Set(["getTokenSupply"]) });
    expect(await readHoldings({ rpcUrl: "x", mint: MINT, streamer: STREAMER, creator: CREATOR, fetchFn: down.fetchFn })).toBeNull();
    const none = rpc({ supply: 0n, balances: {} });
    expect(await readHoldings({ rpcUrl: "x", mint: MINT, streamer: STREAMER, creator: CREATOR, fetchFn: none.fetchFn })).toBeNull();
  });

  it("is null for the creator when it is unknown, and the Streamer's share still reads", async () => {
    const r = rpc({ supply: 1_000_000_000n, balances: { [STREAMER]: [20_000_000n] } });
    expect(await readHoldings({ rpcUrl: "x", mint: MINT, streamer: STREAMER, creator: null, fetchFn: r.fetchFn })).toEqual({ streamerPct: 2, creatorPct: null, knownWalletsOnly: false });
  });
});

describe("the coin's creator from its bonding curve", () => {
  it("reads the 32 bytes after `complete` (offset 49)", () => {
    const b = new Uint8Array(150);
    b.set(Uint8Array.from({ length: 32 }, (_, i) => i + 1), 49);
    const key = creatorFromCurve(b);
    expect(key).toBe("4wBqpZM9xaSheZzJSMawUKKwhdpChKbZ5eu5ky4Vigw");
  });
  it("is null for short data", () => expect(creatorFromCurve(new Uint8Array(10))).toBeNull());
});
