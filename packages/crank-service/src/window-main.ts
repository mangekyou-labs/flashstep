import { SEED_AMOUNT } from "./keeper.ts";
import { sponsoredSolUsdFeed } from "./programs.ts";
import { FAUCET_DEMO_MINT, tokenAmount, tokenAta } from "@flashstep/predict-client";
import { address, createSolanaRpc } from "@solana/kit";
import { rpcChain, rpcEndpoint, slotTicks } from "./chain.ts";
import { clusterCheck } from "./devnet.ts";
import { loadSigner } from "./signer.ts";
import { RpcHealth } from "./rpc-health.ts";
import { Sampler } from "./sampler.ts";
import { sponsoredFeedSource } from "./pyth.ts";
import { historyRpc, sponsoredFeedHistory } from "./pyth-history.ts";
import { rpcYesHolders } from "./topup.ts";
import { devnetSender } from "./reconcile.ts";
import { windowHost } from "./window-host.ts";
import { boundedRunner } from "./window-runner.ts";
import { windowKeeper } from "./window-keeper.ts";

function need(name: string) {
  const v = process.env[name]?.trim();
  if (!v) throw new Error("Missing " + name);
  return v;
}
if (need("REHEARSAL_SIGNING") !== "synthetic-devnet") throw new Error("Signing disabled");
const host = need("CRANK_HOST");
if (host !== "a" && host !== "b") throw new Error("Unknown host");
const read = need("CRANK_READ_RPC"),
  predict = need("KEEPER_PREDICT_RPC"),
  readings = need("KEEPER_READINGS_RPC");
const send = need("CRANK_SEND_RPCS")
  .split(",")
  .map((entry) => {
    const [name, ...parts] = entry.split("=");
    return { name, url: parts.join("=") };
  });
if (send.length < 2) throw new Error("Two send endpoints required");
const cluster = clusterCheck([read, predict, readings, ...send.map((r) => r.url)]);
if ((await cluster()) !== "devnet") throw new Error("Devnet required");
const signer = await loadSigner(process.env);
const chain = rpcChain(read);
const health = new RpcHealth();
const market = health.watch(rpcChain(predict));
const programId = address(need("CRANK_PROGRAM_ID"));
const sampler = new Sampler({
  signer: signer as never,
  chain,
  programId,
  slots: (s) => slotTicks(chain, s),
  endpoints: send.map((r) => rpcEndpoint(r.name, r.url)),
  pyth: sponsoredFeedSource(chain),
  history: sponsoredFeedHistory(historyRpc(read)),
  retainSampleLogs: process.env.READINGS_RETAIN_SAMPLE_LOGS === "1",
  feeCapLamports: Number(process.env.CRANK_FEE_CAP_LAMPORTS ?? 2000000),
  log: (e) => console.log(JSON.stringify({ host, sampler: e.type })),
});
const run = boundedRunner({
  sampler,
  well: () => health.pass(),
  alert: (request, step) => console.error(JSON.stringify({ host, request, step })),
  advance: windowKeeper({
    resolver: { address: address(signer.address) },
    readingsProgram: programId,
    chain: market,
    readingsChain: health.watch(rpcChain(readings)),
    getSlot: market.getSlot,
    submit: devnetSender(predict, signer as never),
    yesHolders: rpcYesHolders(predict),
    log: (e) => console.log(JSON.stringify({ host, event: e.event })),
  }),
});
const floor = BigInt(need("REHEARSAL_MIN_LAMPORTS"));
if (floor < 1n) throw new Error("Missing SOL reserve");
async function ready() {
  const resolver = address(signer.address);
  const timeout = () => ({ abortSignal: AbortSignal.timeout(5000) });
  const ata = await tokenAta(resolver, FAUCET_DEMO_MINT);
  const feed = await sponsoredSolUsdFeed();
  const [available, clock, healthy, sol, usdc, recent] = await Promise.all([
    signer.isAvailable(),
    market.getClockUnix(),
    health.pass(),
    createSolanaRpc(predict).getBalance(resolver, { commitment: "confirmed" }).send(timeout()),
    market.getAccountData(ata),
    createSolanaRpc(read).getSignaturesForAddress(feed, { limit: 5, commitment: "confirmed" }).send(timeout()),
  ]);
  if (
    !available ||
    !healthy ||
    Math.abs(clock - Date.now() / 1000) > 10 ||
    sol.value < floor ||
    tokenAmount(usdc) < SEED_AMOUNT ||
    !recent.some((r) => r.err === null && r.blockTime !== null && Math.abs(Number(r.blockTime) - clock) < 120)
  )
    throw new Error("Readiness failed");
  return resolver;
}
windowHost({
  resolver: signer.address,
  ready,
  host,
  token: need("HOST_TOKEN"),
  origin: need("REHEARSAL_ORIGIN"),
  cluster,
  run,
}).listen(Number(need("PORT")));
