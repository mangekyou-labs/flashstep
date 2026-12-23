import { describe, expect, it } from "vitest";
import { AlertMonitor, telegramNotifier } from "../src/alerts.ts";
import { HEARTBEAT_STALE_S } from "../src/heartbeat.ts";
import { TopUpShort } from "../src/keeper.ts";

const T0 = 1_800_000_000;
function setup() {
  const alerts: string[] = [];
  let now = T0;
  const m = new AlertMonitor({ notify: async t => void alerts.push(t), now: () => now });
  return { m, alerts, advance: (s: number) => (now += s) };
}
const sent = (slot: number, ok: string[]) => ({ type: "sent" as const, slot, ok, failed: [], microLamportsPerCu: 1 });

describe("Telegram alerts", () => {
  it("fires on an empty 5-second slice (a slice of slots where no endpoint accepted a Sample)", async () => {
    const { m, alerts } = setup();
    for (let s = 1008; s < 1020; s++) m.onSamplerEvent("M1", sent(s, ["a"]));
    for (let s = 1020; s < 1032; s++) m.onSamplerEvent("M1", sent(s, []));
    m.onSamplerEvent("M1", sent(1032, ["a"])); // rolls over; the middle slice was empty
    await m.flush();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatch(/empty 5-second slice/);
  });

  it("says once that a Reading could not be finalized late, and that a Split top-up is short", async () => {
    const { m, alerts } = setup();
    for (const attempts of [1, 2]) m.onSamplerEvent("M1", { type: "late-failed", attempts, error: "no signed SOL/USD update found near the pin" });
    for (let i = 0; i < 2; i++) m.onTopUpShort(new TopUpShort("M1" as never, 5_225_792n, 1_000_000n));
    await m.flush();
    expect(alerts).toEqual([
      expect.stringMatching(/Reading on M1 missed its Pyth price.*no signed SOL\/USD update/),
      expect.stringMatching(/needs 5\.225792 Demo USDC and the resolver holds 1\.000000\. Fund the resolver/),
    ]);
  });

  it("a slot skipped on purpose (graduation gap) does not make a slice empty", async () => {
    const { m, alerts } = setup();
    for (let s = 1008; s < 1020; s++) m.onSamplerEvent("M1", { type: "skipped", slot: s, why: "curve complete and no pool yet" });
    m.onSamplerEvent("M1", sent(1020, ["a"]));
    await m.flush();
    expect(alerts).toEqual([]);
  });

  it("fires when a host's heartbeat is older than 15 s, once until it recovers", async () => {
    const { m, alerts, advance } = setup();
    const status = () => ({ hosts: { a: T0, b: T0 + 100 }, leaderHost: "b", leaderBeatAt: T0 + 100 });
    advance(100 + HEARTBEAT_STALE_S); // a is 115 s old... b exactly 15 s old
    await m.check(status());
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatch(/host a.*heartbeat/);
    await m.check(status());
    expect(alerts).toHaveLength(1);
    advance(1); // b now 16 s old
    await m.check(status());
    expect(alerts).toHaveLength(2);
    expect(alerts[1]).toMatch(/host b/);
  });

  it("fires when a resolve has not been sent within 2 minutes of the end Reading", async () => {
    const { m, alerts, advance } = setup();
    m.expectResolve("MKT", T0);
    const fresh = { hosts: {}, leaderHost: null, leaderBeatAt: null };
    advance(120);
    await m.check(fresh);
    expect(alerts.filter(a => /resolve/.test(a))).toEqual([]);
    advance(1);
    await m.check(fresh);
    expect(alerts.filter(a => /resolve/.test(a))).toHaveLength(1);
    m.resolveSent("MKT");
    m.expectResolve("OK", T0 + 200);
    m.resolveSent("OK");
    advance(500);
    await m.check(fresh);
    expect(alerts.filter(a => /resolve/.test(a))).toHaveLength(1);
  });

  it("the Telegram notifier posts to the bot API", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const n = telegramNotifier({ token: "T", chatId: "C", fetch: (async (url: string, init: any) => (calls.push({ url, body: JSON.parse(init.body) }), { ok: true })) as never });
    await n("hello");
    expect(calls).toEqual([{ url: "https://api.telegram.org/botT/sendMessage", body: { chat_id: "C", text: "hello" } }]);
  });
});
