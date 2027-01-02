import { address } from "@solana/kit";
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
windowHost({ host, token: need("HOST_TOKEN"), origin: need("REHEARSAL_ORIGIN"), cluster, run }).listen(Number(need("PORT")));
