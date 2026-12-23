/**
 * The Crank service, Sampler role. Config is all environment:
 *   CRANK_SIGNER           Keychain backend config (JSON), see signer.ts
 *   CRANK_PROGRAM_ID       the Readings program
 *   CRANK_READ_RPC         RPC for reads and the slot clock
 *   CRANK_SEND_RPCS        two or more staked RPCs: name=url,name=url
 *   CRANK_SCHEDULE         path to a JSON list of lookbacks [{ "market", "mint", "pinnedAt" }]
 *   CRANK_FEE_CAP_LAMPORTS per-Reading fee cap (default 2000000)
 */
import { readFileSync } from "node:fs";
import { address } from "@solana/kit";
import { rpcChain, rpcEndpoint, slotTicks } from "./chain.ts";
import { sponsoredFeedSource } from "./pyth.ts";
import { historyRpc, sponsoredFeedHistory } from "./pyth-history.ts";
import { Sampler } from "./sampler.ts";
import { loadSigner } from "./signer.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} is not set`); })();

const signer = await loadSigner(process.env);
const chain = rpcChain(need("CRANK_READ_RPC"));
const endpoints = need("CRANK_SEND_RPCS").split(",").map(p => {
  const [name, ...url] = p.split("=");
  return rpcEndpoint(name, url.join("="));
});
if (endpoints.length < 2) throw new Error("CRANK_SEND_RPCS needs two staked RPCs");

const sampler = new Sampler({
  programId: address(need("CRANK_PROGRAM_ID")),
  signer: signer as never,
  chain,
  endpoints,
  pyth: sponsoredFeedSource(chain),
  history: sponsoredFeedHistory(historyRpc(need("CRANK_READ_RPC"))),
  slots: s => slotTicks(chain, s),
    retainSampleLogs: process.env.READINGS_RETAIN_SAMPLE_LOGS === "1",
  feeCapLamports: Number(process.env.CRANK_FEE_CAP_LAMPORTS ?? 2_000_000),
  log: e => console.log(JSON.stringify(e)),
});

const schedule = JSON.parse(readFileSync(need("CRANK_SCHEDULE"), "utf8")) as { market: string; mint: string; pinnedAt: number }[];
await Promise.all(
  schedule.map(async l => {
    const r = await sampler.runLookback({ market: address(l.market), mint: address(l.mint), pinnedAt: l.pinnedAt });
    console.log(JSON.stringify({ done: l.market, thin: r.reading.thin, samples: r.reading.sampleCount, lost: r.slotsLost, fees: r.feesSpentLamports }));
  }),
);
