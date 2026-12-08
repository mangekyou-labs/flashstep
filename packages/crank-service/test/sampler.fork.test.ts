// The Sampler against a Surfpool fork of mainnet, in real time: a 30 s lookback on a real Pump.fun
// bonding curve. Needs `surfpool` on PATH, network access to a mainnet RPC (SURFPOOL_FORK_RPC) and
// the built program:  cd packages/solana && NO_DNA=1 ~/.avm/bin/anchor-1.2.2 build
// Signs only with throwaway in-memory keys; nothing is sent to mainnet.
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Address, address, generateKeyPairSigner, getAddressEncoder, type KeyPairSigner } from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeReading, decodeSampleLog } from "../src/accounts.ts";
import { type Chain, rpcChain, rpcEndpoint, slotTicks } from "../src/chain.ts";
import { curveAddress, readingAddresses, recordSampleIx, setComputeUnitLimitIx } from "../src/programs.ts";
import { type PythSource } from "../src/pyth.ts";
import { Sampler } from "../src/sampler.ts";
import { buildWireTx } from "../src/tx.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const solanaDir = path.resolve(here, "../../solana");
const PORT = 20000 + (process.pid % 9000) * 2; // clear of the other fork tests' ports
const URL = `http://127.0.0.1:${PORT}`;
const FORK_RPC = process.env.SURFPOOL_FORK_RPC ?? "https://api.mainnet-beta.solana.com";
const LIVE_MINT = address("EL1V2wd6VSc6y8RsrZqQeCM3GHv4JU33fjgHjkvFpump"); // on its curve when written
const PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const SOL_USD_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const SYSTEM = address("11111111111111111111111111111111");
const BPF_LOADER_2 = "BPFLoader2111111111111111111111111111111111";
const IDL = JSON.parse(readFileSync(path.join(solanaDir, "target/idl/readings.json"), "utf8"));
const programId = address(IDL.address);
const enc = getAddressEncoder();

let rpcId = 0;
async function rpc(method: string, params: unknown[] = []) {
  const r = await fetch(URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const j = (await r.json()) as { result?: any; error?: unknown };
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}
const setAccount = (a: string, o: { lamports: number; data?: Uint8Array; owner: string; executable?: boolean }) =>
  rpc("surfnet_setAccount", [a, { lamports: o.lamports, data: o.data && Buffer.from(o.data).toString("hex"), owner: o.owner, executable: o.executable }]);

const chain: Chain = rpcChain(URL);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const disc = (name: string) => Uint8Array.from(IDL.instructions.find((i: any) => i.name === name).discriminator);
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap(x => [...x]));

async function sendAndWait(signer: KeyPairSigner, ixs: Parameters<typeof buildWireTx>[1], done: () => Promise<boolean>) {
  for (let i = 0; i < 20; i++) {
    const wire = await buildWireTx(signer, ixs, await chain.getLatestBlockhash());
    try {
      await rpcEndpoint("setup", URL).send(wire);
    } catch (e) {
      if (!/Failed to fetch accounts from remote|timeout/.test(String(e))) throw e; // the public RPC rate-limits lazy fetches
    }
    for (let j = 0; j < 10; j++) {
      if (await done().catch(() => false)) return; // a lazy remote fetch of a missing account can hang
      await wait(200);
    }
  }
  throw new Error("setup transaction never took effect");
}

let surf: ChildProcess;
let crank: KeyPairSigner;
let curve: Address;
let liveCurveBytes: Uint8Array;
/** chain unix time minus wall time, so the Sampler's pacing follows the fork's clock. */
let clockOffset = 0;
const chainNow = () => Math.floor(Date.now() / 1000) + clockOffset;

/** Priority-paid Pyth: the real sponsored feed when its price is fresh, else a posted stand-in at the pinned time. */
const pythStandIn = (): PythSource => ({
  async priceAccountAt(pinnedAt) {
    const key = (await generateKeyPairSigner()).address;
    const b = new Uint8Array(8 + 32 + 1 + 32 + 8 + 8 + 4 + 8 + 8 + 8 + 8 + 8);
    const v = new DataView(b.buffer);
    b.set([34, 241, 35, 99, 157, 126, 244, 205], 0);
    b[40] = 1;
    b.set(Uint8Array.from(Buffer.from(SOL_USD_FEED, "hex")), 41);
    v.setBigInt64(73, 15_000_000_000n, true);
    v.setInt32(89, -8, true);
    v.setBigInt64(93, BigInt(pinnedAt), true);
    await setAccount(key, { lamports: 1_000_000, owner: PYTH_RECEIVER, data: b });
    return key;
  },
});

const priceOf = (quote: bigint, base: bigint) => (quote * 10n ** 6n * 10n ** 9n) / base;

beforeAll(async () => {
  surf = spawn("surfpool", ["start", "--ci", "--no-tui", "--no-studio", "--no-deploy", "-u", FORK_RPC, "-p", String(PORT), "-w", String(PORT + 1), "--skip-blockhash-check"], {
    stdio: "ignore",
    env: { ...process.env, NO_DNA: "1" },
  });
  for (let i = 0; i < 100; i++) {
    try {
      await rpc("getHealth");
      break;
    } catch {
      await wait(300);
    }
  }
  crank = await generateKeyPairSigner();
  const authority = await generateKeyPairSigner();
  for (const k of [crank, authority]) await setAccount(k.address, { lamports: 50_000_000_000, owner: SYSTEM, data: new Uint8Array() });
  await setAccount(programId, { lamports: 1_000_000_000, data: readFileSync(path.join(solanaDir, "target/deploy/readings.so")), owner: BPF_LOADER_2, executable: true });

  const { config } = await readingAddresses(programId, { market: SYSTEM, pinnedAt: 0 });
  const A = (a: Address, role: number) => ({ address: a, role });
  await sendAndWait(authority, [{ programAddress: programId, data: cat(disc("initialize_config"), Uint8Array.from(enc.encode(authority.address))), accounts: [A(authority.address, 3), A(config, 1), A(SYSTEM, 0)] }], async () => (await chain.getAccountData(config)) !== null);
  await sendAndWait(authority, [{ programAddress: programId, data: cat(disc("set_crank"), Uint8Array.from(enc.encode(crank.address)), Uint8Array.of(1)), accounts: [A(authority.address, 2), A(config, 1)] }], async () => {
    const d = await chain.getAccountData(config);
    return !!d && d.length > 8 + 32 + 4 && new DataView(d.buffer, d.byteOffset).getUint32(40, true) === 1;
  });

  curve = await curveAddress(LIVE_MINT);
  await chain.getAccountData(LIVE_MINT); // pull the real accounts into the fork's cache now
  liveCurveBytes = (await chain.getAccountData(curve))!;
  expect(liveCurveBytes[48]).toBe(0); // still on the curve
  clockOffset = (await chain.getClockUnix()) - Math.floor(Date.now() / 1000);
});

afterAll(() => surf?.kill());

describe("Sampler on a Surfpool fork", () => {
  it("a 30 s lookback on a real curve ends with a non-thin Reading, and survives one RPC dying mid-lookback", async () => {
    // endpoint B is a pass-through proxy to the fork that we kill part-way through
    const sockets = new Set<Socket>();
    const proxy: Server = createServer(async (req, res) => {
      const body: Buffer[] = [];
      for await (const c of req) body.push(c as Buffer);
      const r = await fetch(URL, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(body) });
      res.writeHead(r.status, { "content-type": "application/json" }).end(await r.text());
    });
    proxy.on("connection", s => (sockets.add(s), s.on("close", () => sockets.delete(s))));
    await new Promise<void>(r => proxy.listen(PORT + 5, "127.0.0.1", r));

    const market = (await generateKeyPairSigner()).address;
    const pinnedAt = chainNow() + 36; // the lookback opens in 6 s
    const events: string[] = [];
    const sampler = new Sampler({
      programId,
      signer: crank,
      chain,
      endpoints: [rpcEndpoint("fork", URL), rpcEndpoint("proxy", `http://127.0.0.1:${PORT + 5}`)],
      pyth: pythStandIn(),
      slots: signal => slotTicks(chain, signal, 50),
      now: chainNow,
      log: e => e.type === "sent" && events.push(`${e.slot}:${e.ok.join("+")}:${e.failed.map(f => f.error).join("|")}`),
    });
    const killAt = setTimeout(() => (proxy.close(), sockets.forEach(s => s.destroy())), 16_000); // mid-lookback
    const result = await sampler.runLookback({ market, mint: LIVE_MINT, pinnedAt });
    clearTimeout(killAt);

    const { reading: readingAddr, log } = await readingAddresses(programId, { market, pinnedAt });
    const reading = decodeReading((await chain.getAccountData(readingAddr))!);
    expect(reading.finalized).toBe(true);
    expect(reading.thin).toBe(false);
    expect(reading.emptySlices).toBe(0);
    expect(reading.sampleCount).toBeGreaterThanOrEqual(20);
    expect(reading.pythPrice).toBe(15_000_000_000n);
    // the median is the curve's price, computed here from the real reserves
    const dv = new DataView(liveCurveBytes.buffer, liveCurveBytes.byteOffset);
    expect(reading.medianPrice).toBe(priceOf(dv.getBigUint64(16, true), dv.getBigUint64(8, true)));
    // one RPC died, the other carried on: later slots are all "fork" only
    expect(events.some(e => e.includes(":fork+proxy:"))).toBe(true);
    expect(events.at(-1)!.includes(":fork:")).toBe(true);
    expect(result.slotsLost).toBe(0);
    // the log was closed and its rent refunded; the Reading stays
    expect(reading.samplesClosed).toBe(true);
    expect(await chain.getAccountData(log)).toBeNull();
    expect(result.feesSpentLamports).toBeLessThanOrEqual(2_000_000);
  });

  it("a late transaction lands in a later slot and carries that slot's price, never the one it was built under", async () => {
    await wait(20_000); // the public RPC rate-limits Surfpool's lazy fetches of missing accounts; let the window clear
    const market = (await generateKeyPairSigner()).address;
    const pinnedAt = chainNow() + 20; // the lookback is already 10 s old
    // open it through the Sampler's own path
    const { openReadingIx } = await import("../src/programs.ts");
    const addr = await readingAddresses(programId, { market, pinnedAt });
    await sendAndWait(crank, [await openReadingIx({ programId, crank: crank.address, market, mint: LIVE_MINT, pinnedAt })], async () => (await chain.getAccountData(addr.reading)) !== null);

    const ctx = { programId, crank: crank.address.toString() as Address, market, mint: LIVE_MINT, pinnedAt };
    const builtAtSlot = await chain.getSlot();
    // unique bytes: a different CU limit from anything sent before
    const late = await buildWireTx(crank, [setComputeUnitLimitIx(59_000), await recordSampleIx(ctx, curve)], await chain.getLatestBlockhash());

    // the market moves while the transaction is in flight: new reserves, so a new price
    const moved = Uint8Array.from(liveCurveBytes);
    const mv = new DataView(moved.buffer);
    const newVq = mv.getBigUint64(16, true) * 2n;
    mv.setBigUint64(16, newVq, true);
    await setAccount(curve, { lamports: 5_000_000, data: moved, owner: PUMP });
    const vt = mv.getBigUint64(8, true);
    await wait(2000); // several slots go by

    await rpcEndpoint("fork", URL).send(late);
    let samples = [] as ReturnType<typeof decodeSampleLog>;
    for (let i = 0; i < 30 && samples.length === 0; i++) {
      await wait(200);
      const d = await chain.getAccountData(addr.log);
      samples = d ? decodeSampleLog(d) : [];
    }
    expect(samples).toHaveLength(1);
    expect(samples[0].slot).toBeGreaterThan(builtAtSlot + 2); // recorded with the slot it landed in
    expect(samples[0].price).toBe(priceOf(newVq, vt)); // and the price at that slot
    expect(samples[0].price).not.toBe(priceOf(newVq / 2n, vt));
    await setAccount(curve, { lamports: 5_000_000, data: liveCurveBytes, owner: PUMP });
  });
});
