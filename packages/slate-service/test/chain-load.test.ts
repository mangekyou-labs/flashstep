/**
 * Load test: 1,000 simulated Traders on real SSE connections. Checks the three promises of ticket 18:
 * a chain change reaches every watcher inside one slot, a Position change reaches only its owner, and
 * Jupiter is called the same number of times whether 10 or 1,000 people watch.
 */
import { get, Agent, type IncomingMessage } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { SlateConfig } from "../src/config.ts";
import type { AccountUpdate, ChainFeed, FeedHandlers } from "../src/chain-hub.ts";
import { base58, positionOwnerAt } from "../src/base58.ts";
import { JupiterClient } from "../src/jupiter.ts";
import { SlateService } from "../src/service.ts";
import { ev, FakeJupiter } from "./fake-jupiter.ts";

const T0 = 1_796_724_000;
const SLOT_MS = 400;
const config: SlateConfig = {
  leagues: [{ slug: "epl", name: "Premier League" }],
  volumeFloorUsd: 10_000,
  gameDayStartUtcHour: 6,
  cadenceSecs: { live: 5, upcoming: 30, list: 300 },
  requestTimeoutMs: 200,
  listMaxPages: 3,
  heldTtlSecs: 120,
  sseKeepaliveSecs: 5,
};
const registry = { teams: [] };

class FakeFeed implements ChainFeed {
  h = new Map<string, FeedHandlers>();
  subscribe(program: string, h: FeedHandlers) {
    this.h.set(program, h);
    h.onReady?.();
    return () => {};
  }
  emit(program: string, u: AccountUpdate) {
    this.h.get(program)!.onAccount(u);
  }
}

type Watcher = { wallet: string; events: { event: string; at: number; data: any }[]; res?: IncomingMessage };
const walletKey = (n: number) => {
  const b = new Uint8Array(32);
  new DataView(b.buffer).setUint32(0, n + 1);
  b[31] = 7;
  return b;
};
const positionData = (owner: Uint8Array) => {
  const d = new Uint8Array(120);
  d.set(owner, 8);
  return d;
};

async function connect(port: number, n: number): Promise<Watcher[]> {
  const agent = new Agent({ keepAisLive: true, maxSockets: Infinity });
  const ws: Watcher[] = [];
  for (let start = 0; start < n; start += 100) await Promise.all(
    Array.from({ length: Math.min(100, n - start) }, (_, index) => {
      const i = start + index;
      const w: Watcher = { wallet: base58(walletKey(i)), events: [] };
      ws.push(w);
      return new Promise<void>((resolve, reject) => {
        const req = get({ host: "127.0.0.1", port, path: `/stream?wallet=${w.wallet}`, agent }, res => {
          w.res = res;
          let buf = "";
          res.setEncoding("utf8");
          res.on("data", chunk => {
            buf += chunk;
            for (let k = buf.indexOf("\n\n"); k >= 0; k = buf.indexOf("\n\n")) {
              const block = buf.slice(0, k);
              buf = buf.slice(k + 2);
              const event = /^event: (.*)$/m.exec(block)?.[1];
              const data = /^data: (.*)$/m.exec(block)?.[1];
              if (event && data) {
                w.events.push({ event, at: performance.now(), data: JSON.parse(data) });
                if (event === "chain") { req.setTimeout(0); resolve(); } // the hub's hello: connected and registered
              }
            }
          });
        });
        req.on("error", reject);
        req.setTimeout(5000, () => req.destroy(new Error("SSE connection timed out")));
      });
    }),
  );
  return ws;
}

let svc: SlateService | undefined;
let fake: FakeJupiter | undefined;
afterEach(async () => {
  await svc?.close();
  await fake?.stop();
  svc = undefined;
});

async function boot(feed: FakeFeed) {
  fake = new FakeJupiter();
  await fake.start();
  fake.events = [ev({ id: "g1", slug: "epl", home: "A", away: "B", beginAt: T0 - 600, isLive: true })];
  let t = T0;
  svc = new SlateService({
    jupiter: new JupiterClient({ baseUrl: fake.url, timeoutMs: config.requestTimeoutMs }),
    config,
    registry,
    clock: () => t * 1000,
    chain: { feed, programs: { positions: "JUP", markets: "PRED", readings: "READ" }, ownerOf: positionOwnerAt(8) },
  });
  const port = await svc.listen(0);
  return { port, advance: async (s: number) => ((t += s), svc!.tick()) };
}

it("announces the chain feed on the same stream as the Slate", async () => {
  const { port } = await boot(new FakeFeed());
  const abort = AbortSignal.timeout(1000);
  const response = await fetch(`http://127.0.0.1:${port}/stream`, { signal: abort });
  const reader = response.body!.getReader();
  try {
    let received = "";
    while (!received.includes("event: chain\n")) {
      const part = await reader.read();
      if (part.done) break;
      received += new TextDecoder().decode(part.value);
    }
    expect(received).toContain("event: slate\n");
    expect(received).toContain("event: chain\ndata: {\"up\":true}\n\n");
  } finally {
    await reader.cancel().catch(() => {});
  }
});

describe("chain fan-out at 1,000 Traders", () => {
  it("delivers a market change to all 1,000 inside one slot, and a Position change only to its owner", async () => {
    const feed = new FakeFeed();
    const { port } = await boot(feed);
    const watchers = await connect(port, 1000);
    for (const w of watchers) w.events.length = 0;

    const sentAt = performance.now();
    feed.emit("PRED", { pubkey: "MKT", slot: 1, data: new Uint8Array([1, 2, 3]) });
    feed.emit("READ", { pubkey: "READING", slot: 1, data: new Uint8Array([4, 5, 6]) });
    await new Promise(r => setTimeout(r, 150));
    for (const event of ["market", "reading"]) {
      const latency = watchers.map(w => (w.events.find(e => e.event === event)?.at ?? Infinity) - sentAt);
      expect(latency.filter(Number.isFinite)).toHaveLength(1000);
      expect(Math.max(...latency)).toBeLessThan(SLOT_MS);
    }

    // 25 Traders trade: each Position change reaches exactly its owner.
    for (const w of watchers) w.events.length = 0;
    const positionsSentAt = performance.now();
    for (let i = 0; i < 25; i++) feed.emit("JUP", { pubkey: `POS${i}`, slot: 2, data: positionData(walletKey(i * 40)) });
    await new Promise(r => setTimeout(r, 150));
    const hits = watchers.filter(w => w.events.some(e => e.event === "position"));
    expect(hits).toHaveLength(25);
    for (const [index, watcher] of hits.entries()) {
      const updates = watcher.events.filter(e => e.event === "position");
      expect(watcher.wallet).toBe(base58(walletKey(index * 40)));
      expect(updates).toHaveLength(1);
      expect(updates[0].data.pubkey).toBe(`POS${index}`);
      expect(updates[0].at - positionsSentAt).toBeLessThan(SLOT_MS);
    }
    for (const w of watchers) w.res?.destroy();
  }, 30_000);

  it("calls Jupiter the same number of times for 10 watchers and 1,000", async () => {
    const counts: number[] = [];
    for (const n of [10, 1000]) {
      const feed = new FakeFeed();
      const { port, advance } = await boot(feed);
      const watchers = await connect(port, n);
      const before = fake!.calls.length;
      expect(before).toBe(0);
      await advance(0);
      await advance(5);
      await advance(5);
      const afterSharedPoll = fake!.calls.length;
      for (let i = 0; i < 20; i++) feed.emit("JUP", { pubkey: `P${i}`, slot: 3, data: positionData(walletKey(i)) });
      await new Promise(r => setTimeout(r, 100));
      expect(fake!.calls.length).toBe(afterSharedPoll);
      counts.push(fake!.calls.length - before);
      for (const w of watchers) w.res?.destroy();
      await svc!.close();
      await fake!.stop();
    }
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[1]).toBe(counts[0]);
  }, 60_000);
});
