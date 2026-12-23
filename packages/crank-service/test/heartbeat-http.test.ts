import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Coordinator } from "../src/heartbeat.ts";
import { httpHeartbeatStore, startHeartbeatServer } from "../src/heartbeat-http.ts";

let server: Awaited<ReturnType<typeof startHeartbeatServer>>;
let url: string;
beforeAll(async () => {
  server = await startHeartbeatServer({ port: 0, secret: "s3", allowedOrigin: "http://app" });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe("heartbeat over HTTP", () => {
  it("two hosts coordinate through it, and Traders' browsers can read /crank-status", async () => {
    let now = 1_800_000_000;
    const a = new Coordinator({ host: "a", store: httpHeartbeatStore(url, "s3"), now: () => now });
    const b = new Coordinator({ host: "b", store: httpHeartbeatStore(url, "s3"), now: () => now });
    expect(await a.tick()).toBe("leader");
    expect(await b.tick()).toBe("standby");
    now += 30;
    expect(await b.tick()).toBe("leader");
    const res = await fetch(`${url}/crank-status`);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://app");
    expect(await res.json()).toMatchObject({ leaderHost: "b", leaderBeatAt: now });
  });

  it("carries which hosts the RPC refuses", async () => {
    const store = httpHeartbeatStore(url, "s3");
    await store.write("a", 1_800_000_100, false, false);
    expect((await store.read()).unwell).toMatchObject({ a: true });
    await store.write("a", 1_800_000_103, false, true);
    expect((await store.read()).unwell).toMatchObject({ a: false });
  });

  it("refuses a write without the secret", async () => {
    const bad = httpHeartbeatStore(url, "wrong");
    await expect(bad.write("x", 1, true)).rejects.toThrow(/401/);
  });
});
