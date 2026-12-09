import { describe, expect, it } from "vitest";
import { ChainHub, type AccountUpdate, type ChainFeed } from "../src/chain-hub.ts";

const bytesFor = (owner: Uint8Array, offset = 8) => {
  const d = new Uint8Array(200);
  d.set(owner, offset);
  return d;
};
const wallet = (n: number) => new Uint8Array(32).fill(n);
// base58 of 32 bytes is awkward to hand-write; the hub takes an injected encoder so tests use hex-ish names.
const nameOf = (b: Uint8Array) => `w${b[0]}`;

class FakeFeed implements ChainFeed {
  handlers = new Map<string, { onAccount: (u: AccountUpdate) => void; onDown: (e?: unknown) => void }>();
  closed: string[] = [];
  subscribe(program: string, h: { onAccount: (u: AccountUpdate) => void; onDown: (e?: unknown) => void }) {
    this.handlers.set(program, h);
    return () => this.closed.push(program);
  }
}

const programs = { positions: "JUP", markets: "PRED", readings: "READ" };
const mk = (feed: FakeFeed, extra: Partial<ConstructorParameters<typeof ChainHub>[0]> = {}) =>
  new ChainHub({ feed, programs, ownerOf: d => nameOf(d.subarray(8, 40)), ...extra });
const client = (w?: string) => {
  const got: string[] = [];
  return { wallet: w, send: (m: string) => void got.push(m), got };
};

describe("ChainHub", () => {
  it("opens one subscription per program, however many clients connect", () => {
    const feed = new FakeFeed();
    const hub = mk(feed);
    hub.start();
    for (let i = 0; i < 50; i++) hub.addClient(client());
    expect([...feed.handlers.keys()].sort()).toEqual(["JUP", "PRED", "READ"]);
  });

  it("sends a Position change only to the connected Trader who owns it", () => {
    const feed = new FakeFeed();
    const hub = mk(feed);
    hub.start();
    const a = client("w1");
    const b = client("w2");
    hub.addClient(a);
    hub.addClient(b);
    feed.handlers.get("JUP")!.onAccount({ pubkey: "POS1", data: bytesFor(wallet(1)), slot: 10 });
    expect(a.got.filter(m => m.startsWith("event: position"))).toHaveLength(1);
    expect(a.got.join("")).toContain('"pubkey":"POS1"');
    expect(b.got.filter(m => m.startsWith("event: position"))).toHaveLength(0);
  });

  it("drops a Position change nobody connected owns", () => {
    const feed = new FakeFeed();
    const hub = mk(feed);
    hub.start();
    const a = client("w1");
    hub.addClient(a);
    feed.handlers.get("JUP")!.onAccount({ pubkey: "POS9", data: bytesFor(wallet(9)), slot: 10 });
    expect(a.got.filter(m => m.startsWith("event: position"))).toHaveLength(0);
  });

  it("sends Predict market and Reading changes to every client, with the slot", () => {
    const feed = new FakeFeed();
    const hub = mk(feed);
    hub.start();
    const a = client();
    const b = client("w2");
    hub.addClient(a);
    hub.addClient(b);
    feed.handlers.get("PRED")!.onAccount({ pubkey: "MKT", data: new Uint8Array([1, 2, 3]), slot: 77 });
    feed.handlers.get("READ")!.onAccount({ pubkey: "RD", data: new Uint8Array([4]), slot: 78 });
    for (const c of [a, b]) {
      expect(c.got.some(m => m.startsWith("event: market") && m.includes('"slot":77') && m.includes('"data":"AQID"'))).toBe(true);
      expect(c.got.some(m => m.startsWith("event: reading") && m.includes('"slot":78'))).toBe(true);
    }
  });

  it("tells a client the chain feed's state on connect and when it drops, then recovers", () => {
    const feed = new FakeFeed();
    const timers: (() => void)[] = [];
    const hub = mk(feed, { retry: fn => void timers.push(fn) });
    hub.start();
    const a = client();
    hub.addClient(a);
    expect(a.got[0]).toBe('event: chain\ndata: {"up":true}\n\n');
    feed.handlers.get("PRED")!.onDown(new Error("socket closed"));
    expect(a.got.at(-1)).toBe('event: chain\ndata: {"up":false}\n\n');
    expect(hub.up).toBe(false);
    // the hub resubscribes the dropped program when its retry timer fires
    const before = feed.handlers.get("PRED")!;
    timers.shift()!();
    expect(feed.handlers.get("PRED")).not.toBe(before);
    feed.handlers.get("PRED")!.onAccount({ pubkey: "MKT", data: new Uint8Array([1]), slot: 80 });
    expect(hub.up).toBe(true);
    expect(a.got.at(-2)).toBe('event: chain\ndata: {"up":true}\n\n');
  });

  it("reports the feed as down when none is configured", () => {
    const hub = new ChainHub({ feed: undefined, programs, ownerOf: () => null });
    hub.start();
    const a = client();
    hub.addClient(a);
    expect(a.got[0]).toBe('event: chain\ndata: {"up":false}\n\n');
  });

  it("forwards a MarketResult account as a result event to everyone", () => {
    const feed = new FakeFeed();
    const hub = mk(feed);
    hub.start();
    const a = client("w1");
    hub.addClient(a);
    const d = new Uint8Array(60);
    d.set([0xe4, 0x74, 0xc0, 0xea, 0x7d, 0x36, 0x45, 0x8e]);
    feed.handlers.get("JUP")!.onAccount({ pubkey: "RES", data: d, slot: 5 });
    expect(a.got.some(m => m.startsWith("event: result"))).toBe(true);
  });
});
