import { filePairStore } from "./streamer-jobs.ts";
import { fileTopUpStore } from "./topup.ts";
/**
 * The Streamer console's Crank endpoint (phase 1). Run on ONE box that is not a Crank host's only copy; accepted
 * jobs go to the shared jobs file, which both Crank hosts read (host-main.ts, STREAMER_JOBS).
 *   STREAMER_ALLOWLIST     comma-separated Streamer wallets (the curated list)
 *   STREAMER_JOBS          path of the shared jobs file
 *   STREAMER_ALLOWED_ORIGIN  the app origin allowed to call this (CORS)
 *   STREAM_SPLITS_DIR / TOPUP_DIR   same volumes as on the Crank hosts (used to display a Predict Split)
 *   PORT                   default 3500
 *   STREAMER_MODE          `predict` (default: the keeper opens the market on Predict) or `fork` (the Streamer signs the opening on
 *                          the fork, Kora pays the fee, the Crank only samples). `fork` also needs KORA_URL, KORA_FEE_PAYER,
 *                          FORK_COLLATERAL_MINT and optionally KORA_API_KEY and FORK_LOOKUP_TABLE (the address of the table
 *                          holding forkLookupTableAddresses(FORK_COLLATERAL_MINT); a pair needs it).
 *   SYNTHETIC_STREAMER, SYNTHETIC_STREAMER_RPC, SYNTHETIC_STREAMER_PORT   the operator's Devnet stand-in for a Stream, off by default (synthetic.ts)
 */
import { windowStreamer } from "./window-streamer.ts";
import { randomBytes } from "node:crypto";
import { createBroadcastCatalog, splitMarkers } from "./broadcast.ts";
import { clusterCheck } from "./devnet.ts";
import { appendJob, readJobs } from "./jobs-file.ts";
import { fetchPumpCreator, fetchStreamPage } from "./stream-page.ts";
import { forkLookupTableAddresses } from "@flashstep/predict-client";
import { koraRpc } from "./kora.ts";
import { planForkJob, planJob } from "./streamer-jobs.ts";
import { startStreamerServer } from "./streamer-http.ts";
import { startSyntheticServer, syntheticConfig, syntheticOpener } from "./synthetic.ts";
import { StreamDesk } from "./streams.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} is not set`); })();
const now = () => Math.floor(Date.now() / 1000);
const synthetic = syntheticConfig(process.env); // first: a bad setting stops the service before it listens
const shared = process.env.REHEARSAL_ORIGIN !== undefined || process.env.STREAMER_TOKEN !== undefined;
if (shared && !synthetic) throw new Error("Shared Streamer requires synthetic Devnet mode");
const jobsPath = shared ? "" : need("STREAMER_JOBS");
const fork = process.env.STREAMER_MODE === "fork";
let seq = 0;
const ids = { next: () => BigInt(now()) * 10_000n + BigInt(seq++ % 10_000) };

const remote = shared && synthetic ? windowStreamer({
  origin: need("REHEARSAL_ORIGIN"), token: need("STREAMER_TOKEN"), now, ids, cluster: clusterCheck([synthetic.rpc]),
}) : null;

const desk = new StreamDesk({
  allowlist: new Set(remote ? [] : need("STREAMER_ALLOWLIST").split(",").map(s => s.trim()).filter(Boolean)),
  now,
  newCode: () => `FS-${randomBytes(4).toString("hex").toUpperCase()}`,
  fetchStreamText: fetchStreamPage,
  pumpCreator: fetchPumpCreator(),
  open: async ({ stream, choice }) => {
    if (remote) throw new Error("Operator-only rehearsal");
    // fork: the Streamer signs the opening, so the job carries a plan for the console and the hosts only sample.
    const planned = await (fork ? planForkJob : planJob)({ now: now(), choice, stream, ids });
    const { streamer, platform, platformUrl } = stream;
    await appendJob(jobsPath, { ...planned, broadcast: { streamer, platform, platformUrl } });
    return { offered: true, endPinnedAt: planned.endPinnedAt, ...(planned.plan ? { plan: planned.plan } : {}) };
  },
});

const forkConfig = fork
  ? {
      kora: koraRpc(need("KORA_URL"), { apiKey: process.env.KORA_API_KEY }),
      feePayer: need("KORA_FEE_PAYER"),
      lookupTable: process.env.FORK_LOOKUP_TABLE ? { address: process.env.FORK_LOOKUP_TABLE, addresses: await forkLookupTableAddresses(need("FORK_COLLATERAL_MINT") as never) } : undefined,
      // Pair thresholds and seed prices need the opening Reading and a feed for Q and price history (ticket 07 gap): until a
      // deployment supplies `pairTerms`, pairs answer "not offered".
    }
  : undefined;

const splits = splitMarkers(process.env.STREAM_SPLITS_DIR ?? "./stream-splits", process.env.TOPUP_DIR ?? "./topups");
const broadcast = remote?.broadcast ?? createBroadcastCatalog({
  jobs: () => readJobs(jobsPath), isSplit: splits.has,
  pairStore: filePairStore(process.env.PAIR_DIR ?? "./pairs"),
  topUps: fileTopUpStore(process.env.TOPUP_DIR ?? "./topups"),
});
if (synthetic) {
  const open = remote?.open ?? syntheticOpener({ cluster: clusterCheck([synthetic.rpc]), now, ids, jobs: () => readJobs(jobsPath), append: job => appendJob(jobsPath, job) });
  await startSyntheticServer({ port: synthetic.port, open });
  console.log(JSON.stringify({ syntheticStreamer: "devnet", listening: `127.0.0.1:${synthetic.port}` }));
}
await startStreamerServer({ ...(synthetic ? { synthetic: { now } } : {}), broadcast, port: Number(process.env.PORT ?? 3500), desk, allowedOrigin: need("STREAMER_ALLOWED_ORIGIN"), fork: forkConfig });
console.log(JSON.stringify({ streamerConsole: "listening", port: process.env.PORT ?? 3500 }));
