import { describe, expect, it } from "vitest";
import { Coordinator, HEARTBEAT_STALE_S, memoryHeartbeatStore } from "../src/heartbeat.ts";

function hosts() {
  const store = memoryHeartbeatStore();
  let now = 1_800_000_000;
  const a = new Coordinator({ host: "a", store, now: () => now });
  const b = new Coordinator({ host: "b", store, now: () => now });
  return { store, a, b, advance: (s: number) => (now += s), clock: () => now };
}

describe("Crank failover on a heartbeat", () => {
  it("the lowest priority host leads and the other stands by", async () => {
    const h = hosts();
    expect(await h.a.tick()).toBe("leader");
    expect(await h.b.tick()).toBe("standby");
  });

  it("the standby takes over once the leader's heartbeat is older than 15 s, and not before", async () => {
    const h = hosts();
    await h.a.tick();
    await h.b.tick();
    h.advance(HEARTBEAT_STALE_S); // exactly 15 s: still the leader's
    expect(await h.b.tick()).toBe("standby");
    h.advance(1); // the leader host is dead: it never ticks again
    expect(await h.b.tick()).toBe("leader");
  });

  it("a returning old leader does not take leadership back from a live standby", async () => {
    const h = hosts();
    await h.a.tick();
    h.advance(20);
    expect(await h.b.tick()).toBe("leader");
    h.advance(5);
    expect(await h.a.tick()).toBe("standby");
    expect(await h.b.tick()).toBe("leader");
  });

  it("markets may open only while the leader's heartbeat is fresh", async () => {
    const h = hosts();
    await h.a.tick();
    expect(await h.a.canOpenMarkets()).toBe(true);
    h.advance(HEARTBEAT_STALE_S + 1);
    expect(await h.b.canOpenMarkets()).toBe(false);
    await h.b.tick(); // takes over
    expect(await h.b.canOpenMarkets()).toBe(true);
  });

  it("reports staleness for the banner: a never-seen Crank is stale", async () => {
    const h = hosts();
    expect((await h.store.read()).leaderBeatAt).toBeNull();
    await h.a.tick();
    expect((await h.store.read()).leaderBeatAt).toBe(h.clock());
  });

  it("a leader the RPC refuses steps down for a well standby, and does not take the lead back", async () => {
    const h = hosts();
    await h.a.tick();
    await h.b.tick();
    h.advance(3);
    expect(await h.a.tick(false)).toBe("standby");
    h.advance(9);
    expect(await h.b.tick()).toBe("standby"); // a's last leader heartbeat is still fresh
    h.advance(7);
    expect(await h.a.tick(false)).toBe("standby"); // now it is stale, but it is b's to claim
    expect(await h.b.tick()).toBe("leader");
    h.advance(3);
    expect(await h.a.tick(true)).toBe("standby");
    expect(await h.b.tick()).toBe("leader");
  });

  it("a refused leader keeps the lead when nobody better is there", async () => {
    const h = hosts();
    await h.a.tick();
    h.advance(3);
    expect(await h.a.tick(false)).toBe("leader"); // no other host at all
    await h.b.tick(false);
    h.advance(3);
    expect(await h.a.tick(false)).toBe("leader"); // the other one is refused too
    expect(await h.b.tick(false)).toBe("standby");
  });

  it("a refused host still leads when the other host is dead", async () => {
    const h = hosts();
    await h.a.tick();
    await h.b.tick(false);
    h.advance(HEARTBEAT_STALE_S + 1);
    expect(await h.b.tick(false)).toBe("leader");
  });

  it("somebody leads in the end even if the board does not say which hosts are refused", async () => {
    const h = hosts();
    const old = { read: async () => ({ ...await h.store.read(), unwell: undefined }), write: h.store.write };
    let now = h.clock();
    const [a, b] = ["a", "b"].map(host => new Coordinator({ host, store: old, now: () => now }));
    await a.tick();
    await b.tick();
    const roles: string[] = [];
    for (let i = 0; i < 15; i++) {
      now += 3;
      roles.push(await a.tick(false), await b.tick(false));
    }
    expect(roles).toContain("leader");
  });

  it("with such a board and both hosts refused, whoever ends up leading goes on leading", async () => {
    const h = hosts();
    const old = { read: async () => ({ ...await h.store.read(), unwell: undefined }), write: h.store.write };
    let now = h.clock();
    const [a, b] = ["a", "b"].map(host => new Coordinator({ host, store: old, now: () => now }));
    await a.tick();
    await b.tick();
    for (let i = 0; i < 12; i++) {
      now += 3;
      await a.tick(false);
      await b.tick(false);
    }
    const passes: string[] = [];
    for (let i = 0; i < 20; i++) {
      now += 3;
      passes.push(`${await a.tick(false)} ${await b.tick(false)}`);
    }
    expect(new Set(passes)).toEqual(new Set(["leader standby"]));
    // Refusals that end and come back start over: it steps down for the other host again.
    now += 3;
    expect(await a.tick(true)).toBe("leader");
    await b.tick(true);
    now += 3;
    expect(await a.tick(false)).toBe("standby");
  });
});
