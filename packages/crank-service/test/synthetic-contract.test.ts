import { mkdtemp, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { marketPda } from "@flashstep/predict-client";
import { afterEach, describe, expect, it } from "vitest";
import { createBroadcastCatalog } from "../src/broadcast.ts";
import { readJobs } from "../src/jobs-file.ts";
import type { PlannedJob } from "../src/streamer-jobs.ts";
import { startStreamerServer } from "../src/streamer-http.ts";
import { StreamDesk } from "../src/streams.ts";
import { MINT } from "./helpers.ts";

const NOW = 1_800_000_000;
const ID = `synthetic-${MINT}`;
const broadcast = { streamer: "W", platform: "twitch", platformUrl: "https://www.twitch.tv/x" };
const synthetic = {
  job: { kind: "updown", streamId: ID, coin: "$X", mint: MINT, marketId: "7", startPinnedAt: NOW + 120, windowMin: 15 },
  endPinnedAt: NOW + 1050,
  lookbacks: [{ market: "mk", mint: MINT, pinnedAt: NOW + 120 }],
  synthetic: true,
};

describe("a synthetic job in the jobs file", () => {
  const read = async (job: unknown) => {
    const path = join(await mkdtemp(join(tmpdir(), "synthetic-")), "jobs.json");
    await writeFile(path, JSON.stringify([job]));
    return readJobs(path);
  };

  it("is read back as written", async () => {
    expect(await read(synthetic)).toEqual([synthetic]);
  });

  const { synthetic: _marker, ...unmarked } = synthetic;
  it.each([
    ["any marker but true", { ...synthetic, synthetic: false }],
    ["a text marker", { ...synthetic, synthetic: "true" }],
    ["a null marker", { ...synthetic, synthetic: null }],
    ["verified broadcast details", { ...synthetic, broadcast }],
    ["a fork flag", { ...synthetic, fork: true, plan: { streamId: ID, mint: MINT, startPinnedAt: NOW + 120, endPinnedAt: NOW + 1050, legs: [{ marketId: "7", readingId: "7", menu: "UpDown15" }] } }],
    ["a plan", { ...synthetic, plan: {} }],
    ["a pair", { ...synthetic, job: { kind: "pair", streamId: ID, coin: "$X", mint: MINT, lowId: "7", highId: "8", openingPinnedAt: NOW, durationSecs: 3600, menuBps: 5000 } }],
    ["a Stream's id", { ...synthetic, job: { ...synthetic.job, streamId: "stream-1" } }],
    ["a synthetic id without the marker", unmarked],
    ["a synthetic id posing as a Stream", { ...unmarked, broadcast }],
  ])("is refused with %s", async (_name, job) => {
    await expect(read(job)).rejects.toThrow(/Invalid jobs file/);
  });
});

describe("what the public listener says about a synthetic Streamer", () => {
  let server: Awaited<ReturnType<typeof startStreamerServer>> | undefined;
  afterEach(() => void server?.close());

  async function start(on: boolean, jobs = [synthetic as PlannedJob]) {
    const desk = new StreamDesk({ allowlist: new Set(), now: () => NOW, newCode: () => "FS-X", fetchStreamText: async () => "FS-X", pumpCreator: async () => null, open: async () => ({ offered: false, message: "no" }) });
    server = await startStreamerServer({
      port: 0, desk, allowedOrigin: "http://app",
      broadcast: createBroadcastCatalog({ jobs: async () => jobs, isSplit: async () => false }),
      ...(on ? { synthetic: { now: () => NOW } } : {}),
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = async (path: string) => {
      const r = await fetch(url + path);
      return { status: r.status, body: (await r.json()) as any };
    };
    return { url, desk, get };
  }

  it("lists it, labelled and never verified, while the feature is on", async () => {
    const { get } = await start(true);
    const { body } = await get("/streams");
    expect(body.streams).toEqual([{
      id: ID, synthetic: true, verified: false, ended: false, mint: MINT, coin: "$X",
      openMarkets: [{ choice: "updown-15", endPinnedAt: NOW + 1050 }],
      markets: [expect.objectContaining({ id: "7", windowMin: 15, coin: "$X" })],
    }]);
  });

  it("does not list it while the feature is off, but still answers for its markets", async () => {
    const { get } = await start(false);
    expect((await get("/streams")).body).toEqual({ streams: [], syntheticMarkets: [await marketPda(7n)] });
    for (const path of [`/broadcast/${ID}`, "/market/7"]) {
      const { status, body } = await get(path);
      expect(status).toBe(200);
      expect(body).toEqual({ id: ID, synthetic: true, markets: [expect.objectContaining({ id: "7" })] });
    }
  });

  it.each([["on", true], ["off", false]])("names every synthetic market's account while the feature is %s, past the recent listing and never a Stream's", async (_n, on) => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...synthetic, job: { ...synthetic.job, marketId: String(100 + i) } }) as PlannedJob);
    const { synthetic: _marker, ...rest } = synthetic;
    const real = { ...rest, broadcast, job: { ...synthetic.job, streamId: "stream-1", marketId: "7" } } as PlannedJob;
    const { get } = await start(on, [...many, real]);
    const { body } = await get("/streams");
    expect(body.syntheticMarkets).toEqual(await Promise.all(many.map((_, i) => marketPda(BigInt(100 + i)))));
    expect(body.streams).toHaveLength(on ? 1 : 0);
    if (on) {
      expect(body.streams[0].markets).toHaveLength(8);
      for (const m of body.streams[0].markets) expect(body.syntheticMarkets).toContain(m.account);
    }
  });

  it("names none when there are none", async () => {
    const { get } = await start(false, []);
    expect((await get("/streams")).body).toEqual({ streams: [], syntheticMarkets: [] });
  });

  it("gives nobody attribution", async () => {
    const { get } = await start(true);
    expect((await get("/referral/7")).status).toBe(404);
  });

  it("cannot open, register or verify one", async () => {
    const { url, desk } = await start(true);
    const post = (path: string, body: unknown) => fetch(url + path, { method: "POST", body: JSON.stringify(body) });
    for (const path of ["/synthetic/open", "/synthetic", "/streams/synthetic"]) expect((await post(path, { mint: MINT, coin: "$X", window: 15 })).status).toBe(404);
    for (const path of ["/open", "/streams"]) expect((await post(path, { mint: MINT, coin: "$X", window: 15 })).status).toBe(400);
    expect(await (await post(`/streams/${ID}/verify`, { verified: true })).json()).toMatchObject({ verified: false });
    expect(await desk.verify(ID)).toMatchObject({ verified: false });
    expect(desk.get(ID)).toBeUndefined();
  });
});
