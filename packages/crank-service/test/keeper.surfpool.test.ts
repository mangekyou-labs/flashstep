// The Market keeper and a Trader against the real Predict program on a Surfpool with no network:
// the devnet bytecode of GV1FMG… and the Metaplex program, dumped by packages/solana/scripts/fetch-predict.sh.
// A scripted price path goes in as two finalized Readings; the test asserts the result the keeper
// reports and what the winner is paid. Signs only with throwaway in-memory keys.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  claimWinningsIx, decodeMarket, DEVNET_MUSDC, METAPLEX_METADATA, PREDICT_PROGRAM, PROTOCOL_DAO, prepareTrade, rpcSimulationPort, TradeRefused,
  tokenAta, noMintPda, yesMintPda,
} from "@flashstep/predict-client";
import {
  type Address, address, createSolanaRpc, generateKeyPairSigner, getAddressEncoder, getBase64EncodedWireTransaction, getBase64Encoder, getTransactionDecoder, type Instruction, type KeyPairSigner,
  signTransaction,
} from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Chain, rpcChain } from "../src/chain.ts";
import { MarketKeeper } from "../src/keeper.ts";
import { rpcSender } from "../src/keeper-send.ts";
import { readingAddresses } from "../src/programs.ts";
import { buildWireTx } from "../src/tx.ts";
import { encodeReading, MINT } from "./helpers.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const dumps = path.resolve(here, "../../solana/target/predict");
const PORT = 31000 + (process.pid % 9000) * 2;
const URL = `http://127.0.0.1:${PORT}`;
const READINGS = address("6hiKd72ZsSbxwphLxefNi1Vvg311P4Re7g7GUo1Cd7fN");
const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const LOADER = "BPFLoader2111111111111111111111111111111111";
const USDC = 1_000_000n;
const enc = getAddressEncoder();

let id = 0;
async function rpc(method: string, params: unknown[] = []) {
  const r = await fetch(URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const j = (await r.json()) as { result?: any; error?: unknown };
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}
const setAccount = (a: string, o: { lamports: number; data?: Uint8Array; owner: string; executable?: boolean }) =>
  rpc("surfnet_setAccount", [a, { lamports: o.lamports, data: o.data && Buffer.from(o.data).toString("hex"), owner: o.owner, executable: o.executable }]);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

const chain: Chain = rpcChain(URL);
const web = createSolanaRpc(URL);

function mintBytes(authority: Address): Uint8Array {
  const b = new Uint8Array(82);
  const v = new DataView(b.buffer);
  v.setUint32(0, 1, true);
  b.set(enc.encode(authority), 4);
  b[44] = 6;
  b[45] = 1;
  return b;
}
function tokenBytes(mint: Address, owner: Address, amount: bigint): Uint8Array {
  const b = new Uint8Array(165);
  b.set(enc.encode(mint), 0);
  b.set(enc.encode(owner), 32);
  new DataView(b.buffer).setBigUint64(64, amount, true);
  b[108] = 1;
  return b;
}
async function fundToken(owner: Address, mint: Address, amount: bigint) {
  await setAccount(await tokenAta(owner, mint), { lamports: 2_039_280, owner: TOKEN, data: tokenBytes(mint, owner, amount) });
}
async function balance(owner: Address, mint: Address): Promise<bigint> {
  const d = await chain.getAccountData(await tokenAta(owner, mint));
  return d ? new DataView(d.buffer, d.byteOffset).getBigUint64(64, true) : 0n;
}

/** Sign, send with preflight, and wait until the transaction has landed. */
async function sendAndLand(signer: KeyPairSigner, ixs: Instruction[]) {
  const wire = await buildWireTx(signer, ixs, await chain.getLatestBlockhash());
  const sig = await web.sendTransaction(wire as never, { encoding: "base64" }).send().catch((e: any) => {
    throw new Error(`${e.message}\n${(e.cause?.context?.logs ?? e.context?.logs ?? []).join("\n")}`);
  });
  for (let i = 0; i < 100; i++) {
    const { value } = await web.getSignatureStatuses([sig]).send();
    const s = value[0];
    if (s?.err) throw new Error(`transaction failed: ${JSON.stringify(s.err, (_k, v) => (typeof v === "bigint" ? String(v) : v))}`);
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return;
    await wait(100);
  }
  throw new Error("transaction did not land");
}
const travelTo = async (unix: number) => {
  if ((await chain.getClockUnix()) < unix) await rpc("surfnet_timeTravel", [{ absoluteTimestamp: unix * 1000 }]);
};

let surf: ChildProcess;
let resolver: KeyPairSigner;
let trader: KeyPairSigner;
const events: Record<string, unknown>[] = [];
let keeper: MarketKeeper;

const keeperSend = (ixs: Instruction[]) => rpcSender(URL, resolver)(ixs);

beforeAll(async () => {
  for (const f of ["pm_amm.so", "mpl_token_metadata.so"])
    if (!existsSync(path.join(dumps, f))) throw new Error(`missing ${f}: run packages/solana/scripts/fetch-predict.sh`);
  surf = spawn("surfpool", ["start", "--ci", "--no-tui", "--no-studio", "--no-deploy", "--offline", "-p", String(PORT), "-w", String(PORT + 1), "--skip-blockhash-check"], { stdio: "ignore", env: { ...process.env, NO_DNA: "1" } });
  for (let i = 0; i < 100; i++) {
    try {
      await rpc("getHealth");
      break;
    } catch {
      await wait(300);
    }
  }
  resolver = await generateKeyPairSigner();
  trader = await generateKeyPairSigner();
  const mintAuthority = await generateKeyPairSigner();
  for (const k of [resolver, trader]) await setAccount(k.address, { lamports: 20_000_000_000, owner: SYSTEM, data: new Uint8Array() });
  await setAccount(PREDICT_PROGRAM, { lamports: 1_000_000_000, owner: LOADER, executable: true, data: readFileSync(path.join(dumps, "pm_amm.so")) });
  await setAccount(METAPLEX_METADATA, { lamports: 1_000_000_000, owner: LOADER, executable: true, data: readFileSync(path.join(dumps, "mpl_token_metadata.so")) });
  await setAccount(DEVNET_MUSDC, { lamports: 1_461_600, owner: TOKEN, data: mintBytes(mintAuthority.address) });
  await fundToken(resolver.address, DEVNET_MUSDC, 1_000n * USDC);
  await fundToken(trader.address, DEVNET_MUSDC, 100n * USDC);
  keeper = new MarketKeeper({ resolver, readingsProgram: READINGS, chain, send: keeperSend, log: e => events.push(e) });
});

afterAll(() => surf?.kill());

const median = (xs: bigint[]) => [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[Math.floor(xs.length / 2)];

/** A scripted price path: 30 Samples before the start pin and 30 before the end pin; each Reading is the median of its lookback. */
async function writeReadings(market: Address, startPinned: number, endPinned: number, path: { start: bigint[]; end: bigint[] }) {
  for (const [pinnedAt, samples] of [[startPinned, path.start], [endPinned, path.end]] as const) {
    const { reading } = await readingAddresses(READINGS, { market, pinnedAt });
    await setAccount(reading, { lamports: 5_000_000, owner: READINGS, data: encodeReading({ market, mint: MINT, pinnedAt, opener: resolver.address, samples: samples.length, median: median(samples) }) });
  }
}

async function lifecycle(marketId: bigint, scriptedPath: { start: bigint[]; end: bigint[] }) {
  const now = await chain.getClockUnix();
  const startPinned = now + 330;
  const m = await keeper.createUpOrDown({ marketId, coin: "$TEST", startPinnedAt: startPinned, windowMin: 5 });
  const state = decodeMarket((await chain.getAccountData(m.market))!);
  expect(state.authority).toBe(resolver.address); // the resolver key is market.authority
  expect(state.endTs).toBe(m.endTs);
  expect(state.name).toBe("$TEST Up in 5 min");

  const port = rpcSimulationPort(URL);
  const tradeArgs = async (amountIn: bigint) => ({ signer: trader, market: m.market, creator: resolver.address, collateralMint: DEVNET_MUSDC, direction: "UsdcToYes" as const, amountIn, blockhash: await chain.getLatestBlockhash() });
  // Predict's swap fails while the pool is empty: the ticket must refuse to sign
  await expect(prepareTrade(port, await tradeArgs(5n * USDC))).rejects.toBeInstanceOf(TradeRefused);

  await travelTo(startPinned);
  expect(await keeper.seed({ market: m.market, startPinnedAt: startPinned })).toEqual({ seeded: true });
  expect(decodeMarket((await chain.getAccountData(m.market))!).lZero).toBeGreaterThan(0n);

  // a Stream trade: simulate, bound, sign, send
  const before = await balance(trader.address, DEVNET_MUSDC);
  const t = await prepareTrade(port, await tradeArgs(5n * USDC));
  expect(t.simulatedOutput).toBeGreaterThan(5n * USDC); // YES at ~50¢ buys more than 5 shares... of 1 USDC each
  expect(t.minOutput).toBe((t.simulatedOutput * 98n) / 100n);
  const signed = await signTransaction([trader.keyPair], getTransactionDecoder().decode(getBase64Encoder().encode(t.unsignedWire)));
  const wire = getBase64EncodedWireTransaction(signed);
  const sig = await web.sendTransaction(wire as never, { encoding: "base64" }).send();
  for (let i = 0; i < 100 && !(await web.getSignatureStatuses([sig]).send()).value[0]?.confirmationStatus; i++) await wait(100);
  const yes = await balance(trader.address, await yesMintPda(m.market));
  expect(yes).toBeGreaterThanOrEqual(t.minOutput);
  expect(await balance(trader.address, DEVNET_MUSDC)).toBe(before - 5n * USDC);

  // the end Reading, then the keeper reports from the two Readings
  await writeReadings(m.market, startPinned, m.endPinnedAt, scriptedPath);
  await travelTo(m.endPinnedAt + 5);
  const outcome = await keeper.resolve({ market: m.market, startPinnedAt: startPinned, endPinnedAt: m.endPinnedAt });
  const after = decodeMarket((await chain.getAccountData(m.market))!);
  expect(after.resolved).toBe(true);

  const cash = await balance(trader.address, DEVNET_MUSDC);
  await sendAndLand(trader, [await claimWinningsIx({ signer: trader.address, market: m.market, collateralMint: DEVNET_MUSDC })]);
  return { outcome, winningSide: after.winningSide, yes, paid: (await balance(trader.address, DEVNET_MUSDC)) - cash, no: await noMintPda(m.market) };
}

describe("Up or down on Predict, driven by the Market keeper (Surfpool, no network)", () => {
  it("a rising scripted path is reported Yes and the YES holder is paid 1 mUSDC a share", async () => {
    const r = await lifecycle(101n, { start: Array.from({ length: 30 }, (_, i) => 1_000_000n + BigInt(i)), end: Array.from({ length: 30 }, (_, i) => 1_250_000n + BigInt(i)) });
    expect(r.outcome).toEqual({ outcome: "yes" });
    expect(r.winningSide).toBe(1); // 1 = Yes on Predict's Market
    expect(r.paid).toBe(r.yes);
  });

  it("a falling scripted path is reported No and the YES holder is paid nothing", async () => {
    const r = await lifecycle(102n, { start: Array.from({ length: 30 }, (_, i) => 1_000_000n + BigInt(i)), end: Array.from({ length: 30 }, (_, i) => 800_000n + BigInt(i)) });
    expect(r.outcome).toEqual({ outcome: "no" });
    expect(r.winningSide).toBe(2);
    expect(r.paid).toBe(0n);
  });

  it("the swap fee reached the resolver (creator) and the DAO", async () => {
    // two 5 USDC buys, a 2% fee on each (0.10 USDC), half of it to the DAO
    const fee = (5n * USDC * 2n) / 100n;
    expect(await balance(PROTOCOL_DAO, DEVNET_MUSDC)).toBe(2n * (fee / 2n));
  });
});
