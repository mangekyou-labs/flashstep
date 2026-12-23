// A Crank that was down through a lookback, against the real programs on a Surfpool with no network: Readings,
// Predict, and the Devnet bytecode of the Pyth receiver and of the Wormhole program it verifies with. The signed
// price is a real one: the sponsored feed's update 11 s after the pin below, as Devnet recorded it.
// Needs packages/solana/scripts/fetch-predict.sh and an `anchor build`. Signs only with throwaway in-memory keys.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeMarket, DEVNET_MUSDC, METAPLEX_METADATA, PREDICT_PROGRAM, tokenAta } from "@flashstep/predict-client";
import { type Address, address, generateKeyPairSigner, getAddressEncoder, getProgramDerivedAddress, type Instruction, type KeyPairSigner } from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeReading } from "../src/accounts.ts";
import { type Chain, rpcChain, rpcEndpoint, slotTicks } from "../src/chain.ts";
import { rpcSender } from "../src/keeper-send.ts";
import { MarketKeeper, TopUpShort } from "../src/keeper.ts";
import { curveAddress, instructionTag, openReadingIx, PYTH_RECEIVER, readingAddresses, WORMHOLE_PROGRAM } from "../src/programs.ts";
import { decodeFeedUpdate, decodeVaaWrites, type PythHistory } from "../src/pyth-history.ts";
import { Sampler, type SamplerEvent } from "../src/sampler.ts";
import { fileTopUpStore, rpcSplitPayout, rpcYesHolders } from "../src/topup.ts";
import { encodeReading, MINT } from "./helpers.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(here, "../../solana/target");
const fixture = JSON.parse(readFileSync(path.join(here, "fixtures/pyth-devnet-update.json"), "utf8"));
const PORT = 41000 + (process.pid % 9000) * 2;
const URL = `http://127.0.0.1:${PORT}`;
const READINGS = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
const SYSTEM = address("11111111111111111111111111111111");
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const LOADER = "BPFLoader2111111111111111111111111111111111";
const USDC = 1_000_000n;
/** The missed Reading's pin. The clock is already well past it. */
const PIN = 1_797_942_483;
const START = PIN - 330;
const enc = getAddressEncoder();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

let id = 0;
async function rpc(method: string, params: unknown[] = []) {
  const r = await fetch(URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const j = (await r.json()) as { result?: any; error?: unknown };
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}
const setAccount = (a: string, o: { lamports: number; data?: Uint8Array; owner: string; executable?: boolean }) =>
  rpc("surfnet_setAccount", [a, { lamports: o.lamports, data: o.data && Buffer.from(o.data).toString("hex"), owner: o.owner, executable: o.executable }]);

const chain: Chain = rpcChain(URL);
let surf: ChildProcess;
let crank: KeyPairSigner;
let send: (ixs: Instruction[]) => Promise<void>;
let topUpDir: string;

function mintBytes(supply: bigint): Uint8Array {
  const b = new Uint8Array(82); // no mint authority
  new DataView(b.buffer).setBigUint64(36, supply, true);
  b[44] = 6;
  b[45] = 1;
  return b;
}
async function fundToken(owner: Address, mint: Address, amount: bigint) {
  const b = new Uint8Array(165);
  b.set(enc.encode(mint), 0);
  b.set(enc.encode(owner), 32);
  new DataView(b.buffer).setBigUint64(64, amount, true);
  b[108] = 1;
  await setAccount(await tokenAta(owner, mint), { lamports: 2_039_280, owner: TOKEN, data: b });
}
async function balance(owner: Address, mint: Address) {
  const d = await chain.getAccountData(await tokenAta(owner, mint));
  return d ? new DataView(d.buffer, d.byteOffset).getBigUint64(64, true) : 0n;
}
const lamports = async (a: Address) => BigInt((await rpc("getBalance", [a])).value);

beforeAll(async () => {
  const programs: [string, string][] = [
    [READINGS, "deploy/readings.so"], [PREDICT_PROGRAM, "predict/pm_amm.so"], [METAPLEX_METADATA, "predict/mpl_token_metadata.so"],
    [PYTH_RECEIVER, "predict/pyth_receiver.so"], [WORMHOLE_PROGRAM, "predict/wormhole.so"],
  ];
  for (const [, f] of programs) if (!existsSync(path.join(target, f))) throw new Error(`missing ${f}: run anchor build and packages/solana/scripts/fetch-predict.sh`);
  surf = spawn("surfpool", ["start", "--ci", "--no-tui", "--no-studio", "--no-deploy", "--offline", "-p", String(PORT), "-w", String(PORT + 1), "--skip-blockhash-check"], { stdio: "ignore", env: { ...process.env, NO_DNA: "1" } });
  for (let i = 0; i < 100 && !(await rpc("getHealth").catch(() => null)); i++) await wait(300);
  for (const [program, f] of programs) await setAccount(program, { lamports: 1_000_000_000, owner: LOADER, executable: true, data: readFileSync(path.join(target, f)) });
  for (const [a, v] of Object.entries<any>(fixture.accounts)) await setAccount(a, { lamports: v.lamports, owner: v.owner, data: new Uint8Array(Buffer.from(v.data, "base64")) });
  crank = await generateKeyPairSigner();
  send = rpcSender(URL, crank);
  topUpDir = await mkdtemp(path.join(tmpdir(), "late-topup-"));
  await setAccount(crank.address, { lamports: 20_000_000_000, owner: SYSTEM, data: new Uint8Array() });
  await setAccount(DEVNET_MUSDC, { lamports: 1_461_600, owner: TOKEN, data: mintBytes(1_000_000n * USDC) });
  await setAccount(MINT, { lamports: 1_461_600, owner: TOKEN, data: mintBytes(1_000_000_000_000_000n) });
  await setAccount(await curveAddress(MINT), { lamports: 1_461_600, owner: SYSTEM, data: new Uint8Array(100) });
  await fundToken(crank.address, DEVNET_MUSDC, 1_000n * USDC);
  const [config] = await getProgramDerivedAddress({ programAddress: READINGS, seeds: ["config"] });
  const signer = { address: crank.address, role: 3 as const };
  await send([
    { programAddress: READINGS, accounts: [signer, { address: config, role: 1 }, { address: SYSTEM, role: 0 }], data: Uint8Array.from([...instructionTag("initialize_config"), ...enc.encode(crank.address)]) },
    { programAddress: READINGS, accounts: [signer, { address: config, role: 1 }], data: Uint8Array.from([...instructionTag("set_crank"), ...enc.encode(crank.address), 1]) },
  ] as Instruction[]);
});
afterAll(async () => {
  surf?.kill();
  if (topUpDir) await rm(topUpDir, { recursive: true, force: true });
});

/** What a search of the feed's history gives for this pin (pyth-history.test.ts covers the search). */
const history: PythHistory = {
  async updateNear(pinnedAt) {
    expect(pinnedAt).toBe(PIN);
    const u = decodeFeedUpdate(fixture.post)!;
    return { ...decodeVaaWrites([fixture.write], u.encodedVaa)!, postParams: u.postParams, publishTime: u.publishTime };
  },
};

/** A Crank host started now, long after the pin. */
async function restartCrank(market: Address, events: SamplerEvent[] = []) {
  const sampler = new Sampler({
    programId: READINGS, signer: crank, chain, endpoints: [rpcEndpoint("a", URL), rpcEndpoint("b", URL)],
    pyth: { priceAccountAt: async () => { throw new Error("sponsored SOL/USD feed has moved on"); } },
    history, slots: s => slotTicks(chain, s), retainSampleLogs: true, log: e => events.push(e),
  });
  return (await sampler.runLookback({ market, mint: MINT, pinnedAt: PIN })).reading;
}

/** The Samples a Crank took before it stopped: `n` of them, evenly over the lookback. */
async function writeSamples(market: Address, n: number, price: bigint) {
  await send([await openReadingIx({ programId: READINGS, crank: crank.address, market, mint: MINT, pinnedAt: PIN })]);
  const { log } = await readingAddresses(READINGS, { market, pinnedAt: PIN });
  const d = (await chain.getAccountData(log))!;
  const v = new DataView(d.buffer, d.byteOffset);
  const bump = d[44];
  v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) {
    v.setBigUint64(44 + i * 24, BigInt(1000 + i), true);
    v.setBigInt64(52 + i * 24, BigInt(PIN - 30 + Math.floor((i * 30) / (n - 1))), true);
    v.setBigUint64(60 + i * 24, price, true);
  }
  d[44 + n * 24] = bump;
  await setAccount(log, { lamports: 50_000_000, owner: READINGS, data: d });
}
/** A Reading that was finalized on time. */
async function writeReading(market: Address, pinnedAt: number, median: bigint) {
  const { reading } = await readingAddresses(READINGS, { market, pinnedAt });
  await setAccount(reading, { lamports: 5_000_000, owner: READINGS, data: encodeReading({ market, mint: MINT, pinnedAt, opener: crank.address, samples: 30, median }) });
}

const keeper = () => new MarketKeeper({
  resolver: crank, readingsProgram: READINGS, collateralMint: DEVNET_MUSDC, chain, send, log: () => {},
  topUp: { yesHolders: rpcYesHolders(URL), getSlot: chain.getSlot, payout: rpcSplitPayout(URL, crank, topUpDir), store: fileTopUpStore(topUpDir) },
});
/** A real Predict market past its Cutoff, with a Trader holding YES. Predict only opens markets that end later than now, so it is told of the Readings' pins when it resolves. */
async function endedMarket(marketId: bigint, yes: bigint) {
  const m = await keeper().createUpOrDown({ marketId, coin: "$TEST", startPinnedAt: (await chain.getClockUnix()) + 330, windowMin: 5 });
  const trader = (await generateKeyPairSigner()).address;
  if (yes > 0n) await fundToken(trader, decodeMarket((await chain.getAccountData(m.market))!).yesMint, yes);
  await rpc("surfnet_timeTravel", [{ absoluteTimestamp: (m.endPinnedAt + 5) * 1000 }]);
  return { market: m.market, trader };
}
/** Passes of the leader until the top-up is final. */
async function settle(market: Address, startPinnedAt: number, endPinnedAt: number) {
  const k = keeper();
  const outcome = await k.resolve({ market, startPinnedAt, endPinnedAt }).catch(e => (/awaiting finalization/.test(String(e)) ? null : Promise.reject(e)));
  for (let i = 0; i < 60; i++) {
    try {
      await k.resumeTopUp(market);
      return outcome;
    } catch (e) {
      if (!/awaiting finalization/.test(String(e))) throw e;
      await wait(500);
    }
  }
  throw new Error("the top-up never finished");
}

describe("a Crank back more than 30 s after the pin (Surfpool, no network)", () => {
  it("finishes a Reading with no Samples as thin, and the market ends in a Split that pays YES holders 50¢", async () => {
    const { market, trader } = await endedMarket(301n, 10_451_584n);
    await writeReading(market, START, 1_000_000n);
    const before = await lamports(crank.address);
    const events: SamplerEvent[] = [];
    const reading = await restartCrank(market, events);
    expect(reading).toMatchObject({ finalized: true, thin: true, sampleCount: 0, emptySlices: 6 });
    expect(Math.abs(reading.pythPublishTime - PIN)).toBeLessThanOrEqual(30);
    expect(events.map(e => e.type)).toContain("late");

    // Posting the price cost fees only: what is gone beyond them is the rent of the Reading and its SampleLog.
    const { reading: r, log } = await readingAddresses(READINGS, { market, pinnedAt: PIN });
    const spent = before - (await lamports(crank.address)) - (await lamports(r)) - (await lamports(log));
    expect(spent).toBeLessThan(100_000n);

    await settle(market, START, PIN);
    expect(decodeMarket((await chain.getAccountData(market))!)).toMatchObject({ resolved: true, winningSide: 2 });
    expect(await fileTopUpStore(topUpDir).load(market)).toMatchObject({ why: "thin" });
    expect(await balance(trader, DEVNET_MUSDC)).toBe(5_225_792n);
    await settle(market, START, PIN).catch(e => expect(String(e)).toMatch(/already resolved/));
    await keeper().resumeTopUp(market);
    expect(await balance(trader, DEVNET_MUSDC)).toBe(5_225_792n); // never twice
  });

  it("keeps the real result when the Samples were there and only the finalize was missed", async () => {
    const { market } = await endedMarket(302n, 0n);
    await writeReading(market, START, 1_000_000n);
    await writeSamples(market, 30, 1_250_000n);
    expect(await restartCrank(market)).toMatchObject({ finalized: true, thin: false, sampleCount: 30, medianPrice: 1_250_000n });
    expect(await settle(market, START, PIN)).toEqual({ outcome: "yes" });
    expect(decodeMarket((await chain.getAccountData(market))!).winningSide).toBe(1);
  });

  it("ends a market whose opening Reading was missed in a Split too: it was never seeded, so nobody holds shares", async () => {
    const { market } = await endedMarket(303n, 0n);
    expect(await restartCrank(market)).toMatchObject({ finalized: true, thin: true });
    const end = PIN + 330;
    await writeReading(market, end, 1_250_000n);
    expect(await settle(market, PIN, end)).toEqual({ outcome: "split", why: "thin" });
    expect(decodeMarket((await chain.getAccountData(market))!)).toMatchObject({ resolved: true, lZero: 0n });
  });

  it("never opens trading from an opening Reading that was finished late, even with all its Samples", async () => {
    const m = await keeper().createUpOrDown({ marketId: 305n, coin: "$TEST", startPinnedAt: (await chain.getClockUnix()) + 330, windowMin: 5 });
    await writeSamples(m.market, 30, 1_250_000n);
    expect(await restartCrank(m.market)).toMatchObject({ finalized: true, thin: false });
    expect(await keeper().seed({ market: m.market, startPinnedAt: PIN })).toEqual({ seeded: false, reason: "late-start" });
    expect(decodeMarket((await chain.getAccountData(m.market))!).lZero).toBe(0n);
  });

  it("two hosts racing finalize it once and leave no accounts behind", async () => {
    const market = (await generateKeyPairSigner()).address;
    const [a, b] = await Promise.all([restartCrank(market), restartCrank(market)]);
    expect(a).toEqual(b);
    expect(decodeReading((await chain.getAccountData((await readingAddresses(READINGS, { market, pinnedAt: PIN })).reading))!).finalized).toBe(true);
    for (const program of [WORMHOLE_PROGRAM, PYTH_RECEIVER]) {
      // The filter below would also pass if Surfpool listed nothing at all, so see that it lists this program's accounts.
      expect(await rpc("getProgramAccounts", [program, { encoding: "base64" }])).not.toEqual([]);
      const owned = await rpc("getProgramAccounts", [program, { encoding: "base64", filters: [{ memcmp: { offset: program === WORMHOLE_PROGRAM ? 9 : 8, bytes: crank.address } }] }]);
      expect(owned).toEqual([]);
    }
  });

  it("signs nothing while the resolver is short of Demo USDC, and pays once it is funded", async () => {
    const { market, trader } = await endedMarket(304n, 8n * USDC);
    await writeReading(market, START, 1_000_000n);
    await restartCrank(market);
    const held = await balance(crank.address, DEVNET_MUSDC);
    await fundToken(crank.address, DEVNET_MUSDC, USDC);
    await expect(settle(market, START, PIN)).rejects.toThrow(TopUpShort);
    expect(existsSync(path.join(topUpDir, "pending", `${market}-0.json`))).toBe(false);
    await fundToken(crank.address, DEVNET_MUSDC, held);
    for (let i = 0; i < 60 && (await keeper().resumeTopUp(market).then(() => false, () => true)); i++) await wait(500);
    expect(await balance(trader, DEVNET_MUSDC)).toBe(4n * USDC);
  });
});
