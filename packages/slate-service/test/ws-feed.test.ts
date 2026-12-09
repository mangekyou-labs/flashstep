import { describe, expect, it } from "vitest";
import { base58, positionOwnerAt } from "../src/base58.ts";
import { wsProgramFeed } from "../src/ws-feed.ts";

class FakeWS {
  static last: FakeWS;
  sent: string[] = [];
  listeners: Record<string, ((e: any) => void)[]> = {};
  closedByUs = false;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeWS.last = this;
  }
  addEventListener(t: string, f: (e: any) => void) {
    (this.listeners[t] ??= []).push(f);
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.closedByUs = true;
  }
  emit(t: string, e: any = {}) {
    for (const f of this.listeners[t] ?? []) f(e);
  }
}

describe("base58", () => {
  it("encodes the System Program id (32 zero bytes) and a known key", () => {
    expect(base58(new Uint8Array(32))).toBe("11111111111111111111111111111111");
    // Token program id bytes, from the Solana docs
    const token = Uint8Array.from([6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169]);
    expect(base58(token)).toBe("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
  });
  it("reads the owner at an offset", () => {
    const d = new Uint8Array(80);
    expect(positionOwnerAt(8)(d)).toBe("11111111111111111111111111111111");
    expect(positionOwnerAt(60)(d)).toBeNull(); // too short
  });
});

describe("wsProgramFeed", () => {
  it("sends programSubscribe at confirmed and decodes notifications", () => {
    const feed = wsProgramFeed("wss://rpc", FakeWS as never);
    const got: any[] = [];
    let ready = 0;
    feed.subscribe("PROG", { onAccount: u => got.push(u), onDown: () => {}, onReady: () => ready++ });
    const ws = FakeWS.last;
    ws.emit("open");
    const req = JSON.parse(ws.sent[0]);
    expect(req.method).toBe("programSubscribe");
    expect(req.params[0]).toBe("PROG");
    expect(req.params[1]).toMatchObject({ commitment: "confirmed", encoding: "base64" });
    expect(ready).toBe(0);
    ws.emit("message", { data: JSON.stringify({ jsonrpc: "2.0", result: 5, id: req.id }) });
    expect(ready).toBe(1);
    ws.emit("message", {
      data: JSON.stringify({ jsonrpc: "2.0", method: "programNotification", params: { subscription: 5, result: { context: { slot: 99 }, value: { pubkey: "ACC", account: { data: ["AQID", "base64"] } } } } }),
    });
    expect(got).toEqual([{ pubkey: "ACC", slot: 99, data: new Uint8Array([1, 2, 3]) }]);
  });
  it("reports down on close or error, but not when we unsubscribe", () => {
    const feed = wsProgramFeed("wss://rpc", FakeWS as never);
    let down = 0;
    const un = feed.subscribe("P", { onAccount: () => {}, onDown: () => down++ });
    FakeWS.last.emit("close");
    expect(down).toBe(1);
    const ws2feed = wsProgramFeed("wss://rpc", FakeWS as never);
    let d2 = 0;
    const un2 = ws2feed.subscribe("P", { onAccount: () => {}, onDown: () => d2++ });
    const w = FakeWS.last;
    un2();
    w.emit("close");
    expect(d2).toBe(0);
    expect(w.closedByUs).toBe(true);
    void un;
  });
  it("reports down when a subscribe request is refused", () => {
    const feed = wsProgramFeed("wss://rpc", FakeWS as never);
    let down = 0;
    feed.subscribe("P", { onAccount: () => {}, onDown: () => down++ });
    const ws = FakeWS.last;
    ws.emit("open");
    const id = JSON.parse(ws.sent[0]).id;
    ws.emit("message", { data: JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32602, message: "bad" } }) });
    expect(down).toBe(1);
  });
});
