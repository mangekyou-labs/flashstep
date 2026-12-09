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
});
