/**
 * The Streamer console's Crank endpoint (phase 1). Run on ONE box that is not a Crank host's only copy; accepted
 * jobs go to the shared jobs file, which both Crank hosts read (host-main.ts, STREAMER_JOBS).
 *   STREAMER_ALLOWLIST     comma-separated Streamer wallets (the curated list)
 *   STREAMER_JOBS          path of the shared jobs file
 *   STREAMER_ALLOWED_ORIGIN  the app origin allowed to call this (CORS)
 *   PORT                   default 3500
 */
import { randomBytes } from "node:crypto";
import { appendJob } from "./jobs-file.ts";
import { fetchPumpCreator, fetchStreamPage } from "./stream-page.ts";
import { planJob } from "./streamer-jobs.ts";
import { startStreamerServer } from "./streamer-http.ts";
import { StreamDesk } from "./streams.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} is not set`); })();
const now = () => Math.floor(Date.now() / 1000);
const jobsPath = need("STREAMER_JOBS");
let seq = 0;
const ids = { next: () => BigInt(now()) * 10_000n + BigInt(seq++ % 10_000) };

const desk = new StreamDesk({
  allowlist: new Set(need("STREAMER_ALLOWLIST").split(",").map(s => s.trim()).filter(Boolean)),
  now,
  newCode: () => `FS-${randomBytes(4).toString("hex").toUpperCase()}`,
  fetchStreamText: fetchStreamPage,
  pumpCreator: fetchPumpCreator(),
  open: async ({ stream, choice }) => {
    const planned = await planJob({ now: now(), choice, stream, ids });
    await appendJob(jobsPath, planned);
    return { offered: true, endPinnedAt: planned.endPinnedAt };
  },
});

await startStreamerServer({ port: Number(process.env.PORT ?? 3500), desk, allowedOrigin: need("STREAMER_ALLOWED_ORIGIN") });
console.log(JSON.stringify({ streamerConsole: "listening", port: process.env.PORT ?? 3500 }));
