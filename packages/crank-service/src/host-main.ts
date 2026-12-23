/**
 * One Crank host. Run the same command on two hosts with different RPC providers; they share the resolver key
 * (Keychain, new each game day: change CRANK_SIGNER, nothing else) and the heartbeat board.
 *   CRANK_HOST              this host's name, e.g. "a" or "b"
 *   CRANK_HEARTBEAT_URL     the heartbeat board (see heartbeat-main.ts) and CRANK_HEARTBEAT_SECRET
 *   CRANK_SIGNER, CRANK_PROGRAM_ID, CRANK_READ_RPC, CRANK_SEND_RPCS, CRANK_SCHEDULE   as main.ts (the Sampler runs on BOTH hosts)
 *   KEEPER_PREDICT_RPC, KEEPER_READINGS_RPC, KEEPER_SCHEDULE   as keeper-main.ts (only the leader acts)
 *   PREDICT_COLLATERAL_MINT  the Demo USDC mint markets open and seed in (required, no default): 8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A for the pm-amm.xyz faucet
 *   STREAMER_JOBS   (optional) the jobs file the Streamer console writes (streamer-main.ts); polled every pass. PAIR_DIR (default ./pairs) holds pair state, share it like TOPUP_DIR.
 *                   A synthetic Streamer's job is acted on only when every RPC above answers with the Devnet genesis hash.
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID   alerts (omit both to log alerts instead)
 */
import { readFileSync } from "node:fs";
import { address } from "@solana/kit";
import { collateralMintFromEnv, marketPda } from "@flashstep/predict-client";
import { AlertMonitor, telegramNotifier } from "./alerts.ts";
import { rpcChain, rpcEndpoint, slotTicks } from "./chain.ts";
import { clusterCheck } from "./devnet.ts";
import { Coordinator } from "./heartbeat.ts";
import { httpHeartbeatStore } from "./heartbeat-http.ts";
import { splitMarkers } from "./broadcast.ts";
import { hostedPairInputs } from "./pair-inputs.ts";
import { readJobs } from "./jobs-file.ts";
import { advanceMarket, endPinnedAt, type MarketJob, upDownMarketJob } from "./keeper-jobs.ts";
import { streamerIntake } from "./streamer-intake.ts";
import { advancePair, filePairStore, keeperJob, type PairJob, type PlannedJob } from "./streamer-jobs.ts";
import { rpcSender } from "./keeper-send.ts";
import { MarketKeeper, TopUpShort } from "./keeper.ts";
import { fileTopUpStore, rpcSplitPayout, rpcYesHolders } from "./topup.ts";
import { sponsoredFeedSource } from "./pyth.ts";
import { historyRpc, sponsoredFeedHistory } from "./pyth-history.ts";
import { lookbackRetryMs, Sampler } from "./sampler.ts";
import { RpcHealth } from "./rpc-health.ts";
import { loadSigner } from "./signer.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} is not set`); })();
const log = (e: Record<string, unknown>) => console.log(JSON.stringify({ host: process.env.CRANK_HOST, ...e }));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const signer = await loadSigner(process.env);
const store = httpHeartbeatStore(need("CRANK_HEARTBEAT_URL"), need("CRANK_HEARTBEAT_SECRET"));
const coordinator = new Coordinator({ host: need("CRANK_HOST"), store, now: () => Math.floor(Date.now() / 1000) });
const alerts = new AlertMonitor({
  now: () => Math.floor(Date.now() / 1000),
  notify: process.env.TELEGRAM_BOT_TOKEN
    ? telegramNotifier({ token: process.env.TELEGRAM_BOT_TOKEN, chatId: need("TELEGRAM_CHAT_ID") })
    : async t => log({ alert: t }),
});

// Sampler: both hosts, every lookback.
const chain = rpcChain(need("CRANK_READ_RPC"));
const sendRpcs = need("CRANK_SEND_RPCS").split(",").map(p => {
  const [name, ...url] = p.split("=");
  return { name, url: url.join("=") };
});
const endpoints = sendRpcs.map(r => rpcEndpoint(r.name, r.url));
if (endpoints.length < 2) throw new Error("CRANK_SEND_RPCS needs two staked RPCs");
const programId = address(need("CRANK_PROGRAM_ID"));
const samplerSchedule = JSON.parse(readFileSync(need("CRANK_SCHEDULE"), "utf8")) as { market: string; mint: string; pinnedAt: number }[];
// Shared by every lookback, so late Readings are looked up one at a time.
const history = sponsoredFeedHistory(historyRpc(need("CRANK_READ_RPC")));
const startLookback = (l: { market: string; mint: string; pinnedAt: number }, failures = 0) => {
  const sampler = new Sampler({
    programId, signer: signer as never, chain, endpoints, pyth: sponsoredFeedSource(chain), history,
    slots: s => slotTicks(chain, s),
    retainSampleLogs: process.env.READINGS_RETAIN_SAMPLE_LOGS === "1",
    feeCapLamports: Number(process.env.CRANK_FEE_CAP_LAMPORTS ?? 2_000_000),
    log: e => {
      if (e.type === "late" || e.type === "late-failed") log({ sampler: e.type, market: l.market, ...e });
      alerts.onSamplerEvent(l.market, e);
    },
  });
  sampler.runLookback({ market: address(l.market), mint: address(l.mint), pinnedAt: l.pinnedAt }).catch(e => {
    log({ sampler: "failed", market: l.market, error: String(e) });
    setTimeout(() => startLookback(l, failures + 1), lookbackRetryMs(failures + 1, Math.floor(Date.now() / 1000), l.pinnedAt)); // every step can be repeated, and a Reading left unfinished strands its market
  });
};
for (const l of samplerSchedule) startLookback(l);

// Market keeper: only the leader acts.
const health = new RpcHealth();
const predict = health.watch(rpcChain(need("KEEPER_PREDICT_RPC")));
const topUpDir = process.env.TOPUP_DIR ?? "./topups";
const splits = splitMarkers(process.env.STREAM_SPLITS_DIR ?? "./stream-splits", topUpDir);
const keeper = new MarketKeeper({
  resolver: signer as never,
  readingsProgram: programId,
  collateralMint: collateralMintFromEnv(process.env.PREDICT_COLLATERAL_MINT),
  chain: predict,
  readingsChain: health.watch(rpcChain(need("KEEPER_READINGS_RPC"))),
  send: rpcSender(need("KEEPER_PREDICT_RPC"), signer as never),
  canOpenMarkets: () => coordinator.canOpenMarkets(),
  log,
  recordSplit: splits.record,
  topUp: { yesHolders: rpcYesHolders(need("KEEPER_PREDICT_RPC")), getSlot: predict.getSlot, payout: rpcSplitPayout(need("KEEPER_PREDICT_RPC"), signer as never, topUpDir), store: fileTopUpStore(topUpDir) },
});
const jobs = (JSON.parse(readFileSync(need("KEEPER_SCHEDULE"), "utf8")) as { marketId: string; coin: string; startPinnedAt: number; windowMin: number }[])
  .map((s): MarketJob => ({ ...s, marketId: BigInt(s.marketId) }));
for (const j of jobs) alerts.expectResolve(String(j.marketId), endPinnedAt(j));

/** A pair fails with an AggregateError of its sides' errors. */
const keeperFailed = (e: unknown, what: Record<string, unknown>) => {
  for (const x of e instanceof AggregateError ? e.errors : [e]) if (x instanceof TopUpShort) alerts.onTopUpShort(x);
  log({ keeper: "failed", ...what, error: String(e) });
};

// Jobs the Streamer console accepted: both hosts start their Sampler lookbacks, the leader advances the markets.
const pairStore = filePairStore(process.env.PAIR_DIR ?? "./pairs");
const pairs: PairJob[] = [];
const pairInputs = hostedPairInputs(process.env.PAIR_INPUTS_DIR, need("KEEPER_READINGS_RPC"));
const acceptStreamerJob = (p: PlannedJob) => {
  for (const l of p.lookbacks) startLookback(l);
  // A fork job is opened by its Streamer (ticket 23): the Crank only samples its Readings.
  const kj = keeperJob(p);
  if (!kj) return;
  if (kj.kind === "updown") {
    const j = upDownMarketJob(kj);
    jobs.push(j);
    alerts.expectResolve(String(j.marketId), endPinnedAt(j));
  } else {
    pairs.push(kj);
    alerts.expectResolve(kj.lowId, p.endPinnedAt);
  }
};
const streamerJobs = process.env.STREAMER_JOBS;
const pollStreamerJobs = streamerIntake({
  jobs: async () => (streamerJobs ? readJobs(streamerJobs) : []),
  cluster: clusterCheck([need("CRANK_READ_RPC"), ...sendRpcs.map(r => r.url), need("KEEPER_PREDICT_RPC"), need("KEEPER_READINGS_RPC")]),
  marketExists: async id => (await keeper.marketState(await marketPda(BigInt(id)))) !== "missing",
  now: () => Math.floor(Date.now() / 1000),
  accept: acceptStreamerJob,
  log,
});

let wasWell = true;
for (;;) {
  try {
    const well = await health.pass();
    if (well !== wasWell) log({ keeperRpcs: well ? "answering" : "refusing" });
    wasWell = well;
    const role = await coordinator.tick(well);
    await pollStreamerJobs();
    for (const j of pairs) {
      await advancePair(keeper, role, j, {
        now: () => Math.floor(Date.now() / 1000),
        store: pairStore,
        inputs: pairInputs,
        onNotOffered: m => log({ pair: "not-offered", streamId: j.streamId, message: m }),
      }).catch(e => keeperFailed(e, { pair: j.lowId }));
    }
    for (const j of jobs) await advanceMarket(keeper, role, j).catch(e => keeperFailed(e, { market: String(j.marketId) }));
    await alerts.check(await store.read());
  } catch (e) {
    log({ tick: "failed", error: String(e) }); // the board being unreachable shows to Traders as a stale heartbeat
  }
  await sleep(3000);
}
