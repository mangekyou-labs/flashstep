import { afterEach, describe, expect, it, vi } from "vitest";
import { connectSlate, fetchSuggested, fetchTeams, type SlatePayload } from "./client";

const payload = (now: number): SlatePayload => ({ now, games: [], sources: { prices: { stale: false }, scores: { stale: false } } });

class FakeES {
  static last: FakeES;
  listeners: Record<string, (e: { data: string }) => void> = {};
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeES.last = this;
  }
  addEventListener(n: string, f: (e: { data: string }) => void) {
    this.listeners[n] = f;
  }
  close() {}
}

afterEach(() => vi.useRealTimers());

describe("Slate client", () => {
  it("takes pushes from the stream and asks for held Games", () => {
    const got: number[] = [];
    connectSlate({ url: "http://s", held: ["a", "b"], onPayload: p => got.push(p.now), onDown: () => {}, EventSourceCtor: FakeES as never });
    expect(FakeES.last.url).toBe("http://s/stream?held=a%2Cb");
    FakeES.last.listeners.slate({ data: JSON.stringify(payload(7)) });
    expect(got).toEqual([7]);
  });

  it("switches to browser subscriptions only when the Slate chain feed drops", () => {
    const updates = vi.fn();
    const stopFallback = vi.fn();
    const fallback = vi.fn(() => stopFallback);
    const stop = connectSlate({
      url: "http://s",
      wallet: "Trader1",
      onChain: updates,
      startChainFallback: fallback,
      onPayload: () => {},
      onDown: () => {},
      EventSourceCtor: FakeES as never,
    });
    const source = FakeES.last;
    expect(source.url).toBe("http://s/stream?wallet=Trader1");
    expect(fallback).not.toHaveBeenCalled();
    source.listeners.chain({ data: '{"up":true}' });
    source.listeners.position({ data: '{"pubkey":"POS","slot":75,"data":"AQID"}' });
    expect(updates).toHaveBeenCalledWith({ kind: "position", pubkey: "POS", slot: 75, data: "AQID" });
    source.listeners.chain({ data: '{"up":false}' });
    source.listeners.chain({ data: '{"up":false}' });
    expect(fallback).toHaveBeenCalledTimes(1);
    source.listeners.chain({ data: '{"up":true}' });
    expect(stopFallback).toHaveBeenCalledTimes(1);
    stop();
    expect(stopFallback).toHaveBeenCalledTimes(1);
  });

  it("falls back to polling the cached JSON every 5 s when the stream fails, and says it is down on error", async () => {
    vi.useFakeTimers();
    const got: number[] = [];
    let down = 0;
    let n = 0;
    const fetchFn = vi.fn(async (_u: string) => new Response(JSON.stringify(payload(++n))));
    connectSlate({ url: "http://s", onPayload: p => got.push(p.now), onDown: () => down++, EventSourceCtor: FakeES as never, fetchFn: fetchFn as never });
    FakeES.last.onerror!();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(down).toBe(1);
    expect(got).toEqual([1, 2, 3]); // immediately, then at 5 s and 10 s
    expect(fetchFn.mock.calls[0][0]).toBe("http://s/slate");
  });
});

describe("Slate client: Teams and suggestions", () => {
  it("loads the Team registry as Team entries (league slugs)", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({ teams: [{ slug: "arsenal", name: "Arsenal", aliases: ["AFC"], entries: [{ league: "epl", abbr: "ars" }, { league: "ucl", abbr: "ars" }, { league: "epl", abbr: "ars" }] }] }),
    })) as unknown as typeof fetch;
    expect(await fetchTeams("http://s", fetchFn)).toEqual([{ slug: "arsenal", name: "Arsenal", aliases: ["AFC"], leagues: ["epl", "ucl"] }]);
    expect(fetchFn).toHaveBeenCalledWith("http://s/teams");
  });
  it("loads suggested Game ids for a wallet, and an empty list when the service fails", async () => {
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ ids: ["a", "b"] }) })) as unknown as typeof fetch;
    expect(await fetchSuggested("http://s", "Pub1", ok)).toEqual(["a", "b"]);
    expect(ok).toHaveBeenCalledWith("http://s/suggested/Pub1");
    const bad = vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch;
    expect(await fetchSuggested("http://s", "Pub1", bad)).toEqual([]);
    expect(await fetchTeams("http://s", bad)).toEqual([]);
  });
});
