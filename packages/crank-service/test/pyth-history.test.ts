import { readFileSync } from "node:fs";
import type { Address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { decodeFeedUpdate, decodeVaaWrites, type HistoryRpc, historyRpc, type RawTransaction, sponsoredFeedHistory } from "../src/pyth-history.ts";
import { sponsoredSolUsdFeed } from "../src/programs.ts";

type Captured = RawTransaction & { slot: number; blockTime: number };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/pyth-devnet-update.json", import.meta.url), "utf8")) as { write: Captured; post: Captured };
const PIN = 1_797_942_483;
const GUARDIAN_SET = "8d9szTd157GKCLcxBqiLUgB7mek3v65rbsy2ErRyjwQ5";
const update = decodeFeedUpdate(fixture.post)!;
/** Someone reading the feed: what most of its transactions are. */
const reader: RawTransaction = { meta: { err: null }, transaction: { message: { accountKeys: ["11111111111111111111111111111111"], instructions: [{ programIdIndex: 0, accounts: [], data: "3Bxs4h24hBtQy9rw" }] } } };

describe("a sponsored feed update, read back from its transactions", () => {
  it("gives the price message, its publish time and the account that held its VAA", () => {
    expect(update.encodedVaa).toBe("7776KoYhkJRU6ibvZ5nBDoJExdoKauLxVNpVpzWg7rZe");
    expect(Math.abs(update.publishTime - PIN)).toBeLessThanOrEqual(30);
    expect(decodeFeedUpdate(reader)).toBeNull();
    expect(decodeFeedUpdate(fixture.write)).toBeNull();
  });

  it("gives the whole VAA and its guardian set, or nothing when part of it is missing", () => {
    const got = decodeVaaWrites([fixture.post, fixture.write], update.encodedVaa)!;
    expect(got.guardianSet).toBe(GUARDIAN_SET);
    expect(got.vaa[0]).toBe(1); // VAA version
    expect(decodeVaaWrites([fixture.post], update.encodedVaa)).toBeNull();
    expect(decodeVaaWrites([fixture.write], GUARDIAN_SET as Address)).toBeNull();
  });
});

/** A chain of 0.25 s slots, one in ten of them empty, whose feed is read every second and updated once. */
async function chainWith(tip: number, updateAt: number | null = fixture.post.blockTime) {
  const feed = await sponsoredSolUsdFeed();
  const slotAt = (t: number) => 1_000_000 + (t - PIN) * 4;
  const timeOf = (slot: number) => PIN + Math.floor((slot - 1_000_000) / 4);
  let opened = 0;
  const rpc: HistoryRpc = {
    getSlot: async () => slotAt(tip),
    getBlockTime: async slot => (slot % 10 === 3 ? null : timeOf(slot)),
    getBlockSignature: async slot => (slot % 10 === 3 ? null : `t${timeOf(slot)}`),
    async getSignatures(a, before, limit) {
      if (a === update.encodedVaa) return [{ signature: "post", blockTime: fixture.post.blockTime, err: null }, { signature: "write", blockTime: fixture.write.blockTime, err: null }];
      expect(a).toBe(feed);
      const from = before ? Number(before.slice(1)) - 1 : tip;
      return Array.from({ length: limit }, (_, i) => ({ signature: from - i === updateAt ? "post" : `t${from - i}`, blockTime: from - i, err: null }));
    },
    async getTransaction(s) {
      opened++;
      return s === "post" ? fixture.post : s === "write" ? fixture.write : reader;
    },
  };
  return { rpc, opened: () => opened };
}

describe("finding the signed price for a pin", () => {
  it.each([["a minute", 60], ["a day", 86_400], ["a month", 30 * 86_400]])("finds it %s later", async (_name, later) => {
    const { rpc, opened } = await chainWith(PIN + later);
    const got = await sponsoredFeedHistory(rpc).updateNear(PIN);
    expect(got).toMatchObject({ publishTime: update.publishTime, guardianSet: GUARDIAN_SET });
    expect(opened()).toBeLessThan(40);
  });

  it("finds nothing when the feed was not updated near the pin, or the only update is too far from it", async () => {
    expect(await sponsoredFeedHistory((await chainWith(PIN + 86_400, null)).rpc).updateNear(PIN)).toBeNull();
    expect(await sponsoredFeedHistory((await chainWith(PIN + 86_400)).rpc).updateNear(PIN - 40)).toBeNull();
  });

  it("searches for one Reading at a time, and a failed search does not block the next", async () => {
    const { rpc } = await chainWith(PIN + 86_400);
    let calls = 0;
    const history = sponsoredFeedHistory({ ...rpc, getSlot: async () => (calls++ === 0 ? Promise.reject(new Error("rpc down")) : rpc.getSlot()) });
    const [a, b] = await Promise.allSettled([history.updateNear(PIN), history.updateNear(PIN)]);
    expect(a.status).toBe("rejected");
    expect(b).toMatchObject({ status: "fulfilled", value: { publishTime: update.publishTime } });
  });
});

describe("historyRpc", () => {
  const answering = (...answers: { status?: number; body?: unknown }[]) => (async () => {
    const a = answers.shift()!;
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200 });
  }) as unknown as typeof fetch;

  it("waits out a rate limit", async () => {
    const slept: number[] = [];
    const rpc = historyRpc("http://x", { fetchFn: answering({ status: 429 }, { status: 429 }, { body: { result: 7 } }), sleep: async ms => void slept.push(ms) });
    expect(await rpc.getSlot()).toBe(7);
    expect(slept).toEqual([1000, 2000]);
  });

  it("reads a skipped slot as no block, and any other error as an error", async () => {
    const rpc = historyRpc("http://x", { fetchFn: answering({ body: { error: { code: -32009, message: "skipped" } } }, { body: { error: { code: -32007, message: "skipped" } } }, { body: { error: { code: -32011, message: "no history" } } }) });
    expect(await rpc.getBlockTime(1)).toBeNull();
    expect(await rpc.getBlockSignature(1)).toBeNull();
    await expect(rpc.getBlockTime(1)).rejects.toThrow("no history");
  });
});
