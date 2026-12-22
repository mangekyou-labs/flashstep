import { mkdtemp } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aboveCapName, isRehearsalName, upOrDownName } from "@flashstep/predict-client";
import { afterEach, describe, expect, it } from "vitest";
import type { ClusterVerdict } from "../src/devnet.ts";
import { appendJob, readJobs } from "../src/jobs-file.ts";
import { startSyntheticServer, syntheticConfig, syntheticOpener } from "../src/synthetic.ts";
import { validCoin } from "../src/streams.ts";
import { MINT } from "./helpers.ts";

const NOW = 1_800_000_000;
const good = { mint: MINT, coin: "$BONK", window: 15 };

async function world(cluster: () => Promise<ClusterVerdict> = async () => "devnet") {
  const path = join(await mkdtemp(join(tmpdir(), "synthetic-")), "jobs.json");
  let now = NOW;
  let id = 41n;
  const make = () => syntheticOpener({ cluster, now: () => now, ids: { next: () => ++id }, jobs: () => readJobs(path), append: j => appendJob(path, j) });
  return { path, make, open: make(), setNow: (n: number) => (now = n), jobs: () => readJobs(path) };
}

describe("an ordinary market's name", () => {
  it("cannot carry the rehearsal marker, whatever ticker a Streamer registers", () => {
    for (const coin of ["Rehearsal: ", "Rehearsal:", "Rehearsal: $X", "$X: "]) expect(validCoin(MINT, coin)).toBe(false);
    for (const coin of ["Rehearsal", "$Rehearsal", "Rehearsal_", "$ABCDEFGHIJKLMNOP"]) {
      expect(validCoin(MINT, coin)).toBe(true);
      for (const windowMin of [5, 15]) expect(isRehearsalName(upOrDownName({ coin, windowMin }))).toBe(false);
      expect(isRehearsalName(aboveCapName(coin, 1_000_000, NOW))).toBe(false);
    }
    expect(validCoin(MINT, "$ABCDEFGHIJKLMNOPQ")).toBe(false); // 17 characters with the $ is the longest
  });
});

describe("turning the synthetic Streamer on", () => {
  const on = { SYNTHETIC_STREAMER: "devnet", SYNTHETIC_STREAMER_RPC: "http://rpc" };
  it("is off when unset or empty", () => {
    expect(syntheticConfig({})).toBeNull();
    expect(syntheticConfig({ SYNTHETIC_STREAMER: "", SYNTHETIC_STREAMER_RPC: "http://rpc", STREAMER_MODE: "fork" })).toBeNull();
  });
  it("is on for exactly `devnet`, on port 3501 unless told otherwise", () => {
    expect(syntheticConfig(on)).toEqual({ rpc: "http://rpc", port: 3501 });
    expect(syntheticConfig({ ...on, SYNTHETIC_STREAMER_PORT: "3601" })).toEqual({ rpc: "http://rpc", port: 3601 });
  });
  it.each(["1", "true", "Devnet", "devnet ", "mainnet", "off"])("refuses to start for %j", value => {
    expect(() => syntheticConfig({ ...on, SYNTHETIC_STREAMER: value })).toThrow(/SYNTHETIC_STREAMER/);
  });
  it("refuses to start in fork mode, without its RPC, or on a bad or shared port", () => {
    expect(() => syntheticConfig({ ...on, STREAMER_MODE: "fork" })).toThrow(/fork/);
    expect(() => syntheticConfig({ SYNTHETIC_STREAMER: "devnet" })).toThrow(/SYNTHETIC_STREAMER_RPC/);
    expect(() => syntheticConfig({ ...on, SYNTHETIC_STREAMER_PORT: "abc" })).toThrow(/PORT/);
    expect(() => syntheticConfig({ ...on, SYNTHETIC_STREAMER_PORT: "3500" })).toThrow(/PORT/);
  });
});

describe("opening an Up or down market with no Stream behind it", () => {
  it("writes one labelled job on the ordinary schedule and nothing about a Stream", async () => {
    const w = await world();
    expect(await w.open(good)).toEqual({ opened: true, id: `synthetic-${MINT}`, marketId: "42", startPinnedAt: NOW + 120, endPinnedAt: NOW + 1050 });
    const jobs = await w.jobs();
    expect(jobs).toEqual([{
      job: { kind: "updown", streamId: `synthetic-${MINT}`, coin: "$BONK", mint: MINT, marketId: "42", startPinnedAt: NOW + 120, windowMin: 15 },
      endPinnedAt: NOW + 1050,
      lookbacks: [NOW + 120, NOW + 1050].map(pinnedAt => ({ market: expect.any(String), mint: MINT, pinnedAt })),
      synthetic: true,
    }]);
  });

  it.each([
    ["a URL", { ...good, platformUrl: "https://www.twitch.tv/x" }],
    ["a Streamer", { ...good, streamer: MINT }],
    ["verified", { ...good, verified: true }],
    ["a missing window", { mint: MINT, coin: "$BONK" }],
    ["another window", { ...good, window: 10 }],
    ["a window in text", { ...good, window: "15" }],
    ["a bad mint", { ...good, mint: "0OIl" }],
    ["a mint that is not 32 bytes", { ...good, mint: "1".repeat(44) }],
    ["a URL as the ticker", { ...good, coin: "https://x.com" }],
    ["a list", [good]],
    ["null", null],
  ])("refuses %s and writes no job", async (_n, body) => {
    const w = await world();
    expect(await w.open(body)).toMatchObject({ opened: false, reason: "bad-request" });
    expect(await w.jobs()).toEqual([]);
  });

  it.each(["wrong", "unreadable"] as const)("opens nothing when the cluster is %s", async verdict => {
    const w = await world(async () => verdict);
    expect(await w.open(good)).toMatchObject({ opened: false, reason: "not-devnet" });
    expect(await w.jobs()).toEqual([]);
  });

  it("checks the cluster before each opening, and a refusal does not hold the slot", async () => {
    const verdicts: ClusterVerdict[] = ["devnet", "wrong", "devnet"];
    const w = await world(async () => verdicts.shift()!);
    expect(await w.open(good)).toMatchObject({ opened: true });
    w.setNow(NOW + 1050);
    expect(await w.open(good)).toMatchObject({ opened: false, reason: "not-devnet" });
    expect(await w.open(good)).toMatchObject({ opened: true });
  });

  it("lets only one of two simultaneous requests win", async () => {
    const w = await world();
    const all = await Promise.all([w.open(good), w.open({ ...good, window: 5 })]);
    expect(all.filter(r => r.opened)).toHaveLength(1);
    expect(all.find(r => !r.opened)).toMatchObject({ reason: "limit" });
    expect(await w.jobs()).toHaveLength(1);
  });

  it("keeps the limit across a restart, until the market's end pin", async () => {
    const w = await world();
    await w.open(good);
    const restarted = w.make();
    w.setNow(NOW + 1049);
    expect(await restarted(good)).toMatchObject({ opened: false, reason: "limit" });
    w.setNow(NOW + 1050);
    expect(await restarted(good)).toMatchObject({ opened: true });
  });
});

describe("the operator's trigger", () => {
  let server: Awaited<ReturnType<typeof startSyntheticServer>> | undefined;
  afterEach(() => void server?.close());

  async function start() {
    const w = await world();
    server = await startSyntheticServer({ port: 0, open: w.open });
    const { port, address } = server.address() as AddressInfo;
    const send = (o: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) =>
      new Promise<{ status: number; headers: Record<string, unknown>; body: any }>((ok, no) => {
        const r = request({ host: "127.0.0.1", port, method: o.method ?? "POST", path: o.path ?? "/open", headers: o.headers }, async res => {
          let raw = "";
          for await (const c of res) raw += c;
          ok({ status: res.statusCode!, headers: res.headers, body: JSON.parse(raw) });
        });
        r.on("error", no).end(o.body ?? JSON.stringify(good));
      });
    return { ...w, address, port, send };
  }

  it("listens on loopback only and opens a market", async () => {
    const s = await start();
    expect(s.address).toBe("127.0.0.1");
    expect(await s.send({})).toMatchObject({ status: 200, body: { opened: true } });
    expect(await s.send({ headers: { host: `localhost:${s.port}` } })).toMatchObject({ status: 409, body: { reason: "limit" } });
  });

  it("refuses a browser page: any Origin, or a Host that is not loopback", async () => {
    const s = await start();
    for (const headers of [{ origin: "http://localhost:3000" }, { origin: "null" }, { host: "evil.example" }, { host: `127.0.0.1.evil.example:${s.port}` }, { host: `streamer.example.com:${s.port}` }] as Record<string, string>[]) {
      const r = await s.send({ headers });
      expect(r.status).toBe(403);
      expect(r.headers).not.toHaveProperty("access-control-allow-origin");
    }
    expect(await s.jobs()).toEqual([]);
  });

  it("answers bad input and other routes without opening", async () => {
    const s = await start();
    expect((await s.send({ body: "{" })).status).toBe(400);
    expect((await s.send({ body: JSON.stringify({ ...good, verified: true }) })).status).toBe(400);
    expect((await s.send({ body: "x".repeat(9000) })).status).toBe(413);
    expect((await s.send({ method: "GET", body: "" })).status).toBe(404);
    expect((await s.send({ path: "/streams" })).status).toBe(404);
    expect(await s.jobs()).toEqual([]);
  });
});
