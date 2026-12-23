// The Market keeper and a Trader against the real Predict program on a Surfpool with no network:
// the devnet bytecode of GV1FMG… and the Metaplex program, dumped by packages/solana/scripts/fetch-predict.sh.
// A scripted price path goes in as two finalized Readings; the test asserts the result the keeper
// reports and what the winner is paid. Signs only with throwaway in-memory keys.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  coSignSponsoredTransaction, createAtaIdempotentIx, decodeMarket, DEVNET_CHAIN, DEVNET_MUSDC, executeStreamTrade, initializeMarketIx, marketPda, METAPLEX_METADATA, PREDICT_PROGRAM, PROTOCOL_DAO, prepareClaim, prepareRedeemPairs, prepareTrade, rpcSimulationPort, type StreamSponsor, TradeRefused,
  tokenAta, noMintPda, yesMintPda,
} from "@flashstep/predict-client";
import {
  type Address, address, createSolanaRpc, generateKeyPairSigner, getAddressEncoder, getBase64EncodedWireTransaction, getBase64Encoder, getTransactionDecoder, getTransactionEncoder, type Instruction, type KeyPairSigner,
  partiallySignTransaction,
} from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gatewayChain } from "../../kora-gateway/src/chain.ts";
import { claimTermsReader } from "../../kora-gateway/src/claim-terms.ts";
import { type Chain, rpcChain } from "../src/chain.ts";
import { MarketKeeper } from "../src/keeper.ts";
import { rpcSender } from "../src/keeper-send.ts";
import { readingAddresses } from "../src/programs.ts";
import { encodeReading, MINT } from "./helpers.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const dumps = path.resolve(here, "../../solana/target/predict");
const PORT = 31000 + (process.pid % 9000) * 2;
const URL = `http://127.0.0.1:${PORT}`;
const READINGS = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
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

/** Send with preflight and wait until the transaction has landed. */
async function sendAndLand(wire: string) {
  const sig = await web.sendTransaction(wire as never, { encoding: "base64" }).send().catch((e: any) => {
    throw new Error(`${e.message}\n${(e.cause?.context?.logs ?? e.context?.logs ?? []).join("\n")}`);
  });
  for (let i = 0; i < 100; i++) {
    const { value } = await web.getSignatureStatuses([sig]).send();
    const s = value[0];
    if (s?.err) throw new Error(`transaction failed: ${JSON.stringify(s.err, (_k, v) => (typeof v === "bigint" ? String(v) : v))}`);
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return sig;
    await wait(100);
  }
  throw new Error("transaction did not land");
}
const travelTo = async (unix: number) => {
  if ((await chain.getClockUnix()) < unix) await rpc("surfnet_timeTravel", [{ absoluteTimestamp: unix * 1000 }]);
};

let surf: ChildProcess;
let resolver: KeyPairSigner;
let payer: KeyPairSigner;

async function signAsTrader(trader: KeyPairSigner, transaction: Uint8Array, chainId: string) {
  expect(chainId).toBe(DEVNET_CHAIN);
  return Uint8Array.from(getTransactionEncoder().encode(await partiallySignTransaction(
    [trader.keyPair], getTransactionDecoder().decode(transaction),
  )));
}

const sponsor: StreamSponsor = {
  getFeePayer: async () => payer.address,
  async coSign(signer, wire) {
    expect(signer).toBe(payer.address);
    const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
    return getBase64EncodedWireTransaction(await partiallySignTransaction([payer.keyPair], transaction));
  },
};
const SIGNATURE_FEE = 5_000n;
/** What the Kora gateway would answer, read from this chain. No caching here: the clock never moves. */
const claimTerms = (trader: Address, market: Address) => claimTermsReader({ payer: payer.address, chain: gatewayChain(URL), now: () => 0 })(trader, market);
const lamports = async (owner: Address) => (await web.getBalance(owner).send()).value;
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
  payer = await generateKeyPairSigner();
  const mintAuthority = await generateKeyPairSigner();
  for (const k of [resolver, payer]) await setAccount(k.address, { lamports: 20_000_000_000, owner: SYSTEM, data: new Uint8Array() });
  await setAccount(PREDICT_PROGRAM, { lamports: 1_000_000_000, owner: LOADER, executable: true, data: readFileSync(path.join(dumps, "pm_amm.so")) });
  await setAccount(METAPLEX_METADATA, { lamports: 1_000_000_000, owner: LOADER, executable: true, data: readFileSync(path.join(dumps, "mpl_token_metadata.so")) });
  await setAccount(DEVNET_MUSDC, { lamports: 1_461_600, owner: TOKEN, data: mintBytes(mintAuthority.address) });
  await fundToken(resolver.address, DEVNET_MUSDC, 1_000n * USDC);
  keeper = new MarketKeeper({ resolver, readingsProgram: READINGS, collateralMint: DEVNET_MUSDC, chain, send: keeperSend, log: e => events.push(e) });
});

afterAll(() => surf?.kill());

const median = (xs: bigint[]) => [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[Math.floor(xs.length / 2)];

/** Each finalized Reading is the median of 30 Samples from its scripted lookback. */
async function writeReading(market: Address, pinnedAt: number, samples: bigint[]) {
  const { reading } = await readingAddresses(READINGS, { market, pinnedAt });
  await setAccount(reading, { lamports: 5_000_000, owner: READINGS, data: encodeReading({ market, mint: MINT, pinnedAt, opener: resolver.address, samples: samples.length, median: median(samples) }) });
}

async function lifecycle(marketId: bigint, scriptedPath: { start: bigint[]; end: bigint[] }, sell = false) {
  const trader = await generateKeyPairSigner();
  await fundToken(trader.address, DEVNET_MUSDC, 100n * USDC);
  const now = await chain.getClockUnix();
  const startPinned = now + 330;
  const m = await keeper.createUpOrDown({ marketId, coin: "$TEST", startPinnedAt: startPinned, windowMin: 5 });
  const state = decodeMarket((await chain.getAccountData(m.market))!);
  expect(state.authority).toBe(resolver.address); // the resolver key is market.authority
  expect(state.endTs).toBe(m.endTs);
  expect(state.name).toBe("$TEST Up in 5 min");

  const port = rpcSimulationPort(URL);
  const tradeArgs = async (amountIn: bigint) => ({ market: m.market, creator: resolver.address, collateralMint: DEVNET_MUSDC, direction: "UsdcToYes" as const, amountIn, blockhash: await chain.getLatestBlockhash() });
  // Predict's swap fails while the pool is empty: the ticket must refuse to sign
  await expect(prepareTrade(port, { ...await tradeArgs(5n * USDC), signer: trader, feePayer: payer.address })).rejects.toBeInstanceOf(TradeRefused);

  await writeReading(m.market, startPinned, scriptedPath.start);
  await travelTo(startPinned);
  expect(await keeper.seed({ market: m.market, startPinnedAt: startPinned })).toEqual({ seeded: true });
  expect(decodeMarket((await chain.getAccountData(m.market))!).lZero).toBeGreaterThan(0n);

  const yesMint = await yesMintPda(m.market);
  const noMint = await noMintPda(m.market);
  const yesAta = await tokenAta(trader.address, yesMint);
  const noAta = await tokenAta(trader.address, noMint);
  expect(await lamports(trader.address)).toBe(0n);
  expect(await chain.getAccountData(yesAta)).toBeNull();
  expect(await chain.getAccountData(noAta)).toBeNull();

  const before = await balance(trader.address, DEVNET_MUSDC);
  const payerBefore = await lamports(payer.address);
  const execution = {
    port,
    wallet: {
      account: { address: trader.address, chains: [DEVNET_CHAIN] },
      signTransaction: ({ transaction, chain }: { transaction: Uint8Array; chain: string }) => signAsTrader(trader, transaction, chain),
    },
    sponsor,
    rpcUrl: URL,
    trustedRpcs: [URL],
    send: (_url: string, wire: string) => sendAndLand(wire),
  };
  const t = await executeStreamTrade({ ...await tradeArgs(5n * USDC), ...execution });
  expect(t.simulatedOutput).toBeGreaterThan(5n * USDC);
  expect(t.minOutput).toBe((t.simulatedOutput * 98n) / 100n);
  const bought = await balance(trader.address, yesMint);
  expect(bought).toBeGreaterThanOrEqual(t.minOutput);
  expect(await balance(trader.address, DEVNET_MUSDC)).toBe(before - 5n * USDC);
  const ataRent = (await lamports(yesAta)) + (await lamports(noAta));
  expect(ataRent).toBeGreaterThan(0n);
  expect(payerBefore - await lamports(payer.address)).toBeGreaterThan(ataRent);
  expect(await lamports(trader.address)).toBe(0n);

  if (sell) {
    const cashBeforeSell = await balance(trader.address, DEVNET_MUSDC);
    const sold = await executeStreamTrade({ ...await tradeArgs(USDC), ...execution, direction: "YesToUsdc" });
    expect(await balance(trader.address, yesMint)).toBe(bought - USDC);
    expect(await balance(trader.address, DEVNET_MUSDC)).toBeGreaterThanOrEqual(cashBeforeSell + sold.minOutput);
    expect(await lamports(trader.address)).toBe(0n);
  }
  const yes = await balance(trader.address, yesMint);

  // the end Reading, then the keeper reports from the two Readings
  await writeReading(m.market, m.endPinnedAt, scriptedPath.end);
  await travelTo(m.endPinnedAt + 5);
  const outcome = await keeper.resolve({ market: m.market, startPinnedAt: startPinned, endPinnedAt: m.endPinnedAt });
  const after = decodeMarket((await chain.getAccountData(m.market))!);
  expect(after.resolved).toBe(true);

  expect(await lamports(trader.address)).toBe(0n);
  const cash = await balance(trader.address, DEVNET_MUSDC);
  const terms = await claimTerms(trader.address, m.market);
  expect(terms).toEqual({ missing: [], refundLamports: ataRent });
  const claim = await prepareClaim(port, {
    signer: trader.address, feePayer: payer.address, market: m.market, collateralMint: DEVNET_MUSDC,
    blockhash: await chain.getLatestBlockhash(), terms,
  });
  await sendAndLand(await coSignSponsoredTransaction({
    unsignedWire: claim.unsignedWire, trader: trader.address, payer: payer.address, sponsor,
    sign: (transaction, chain) => signAsTrader(trader, transaction, chain),
  }));
  expect(await chain.getAccountData(yesAta)).toBeNull();
  expect(await chain.getAccountData(noAta)).toBeNull();
  // Predict closes both outcome accounts to the Trader, who gives the rent back in the same transaction.
  expect(await lamports(trader.address)).toBe(0n);
  // Buy, perhaps a sell, and claim: two signatures each, and nothing else.
  expect(payerBefore - await lamports(payer.address)).toBe((sell ? 3n : 2n) * 2n * SIGNATURE_FEE);
  const paid = (await balance(trader.address, DEVNET_MUSDC)) - cash;
  expect(claim.amount).toBe(paid);
  return { outcome, winningSide: after.winningSide, yes, paid, no: await noMintPda(m.market) };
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

  it("the zero-SOL Trader can sell shares before claiming the remainder", async () => {
    const r = await lifecycle(103n, { start: Array(30).fill(1_000_000n), end: Array(30).fill(1_250_000n) }, true);
    expect(r.paid).toBe(r.yes);
  });

  it("creates a rehearsal market with the longest ticker, named as one on chain", async () => {
    const m = await keeper.createUpOrDown({ marketId: 104n, coin: "$ABCDEFGHIJKLMNOP", startPinnedAt: (await chain.getClockUnix()) + 330, windowMin: 15, rehearsal: true });
    expect(decodeMarket((await chain.getAccountData(m.market))!).name).toBe("Rehearsal: $ABCDEFGHIJKLMNOP Up in 15 min");
  });

  it("Predict takes a name of 64 bytes and refuses 65", async () => {
    const create = async (marketId: bigint, name: string) =>
      keeperSend([await initializeMarketIx({ authority: resolver.address, marketId, endTs: (await chain.getClockUnix()) + 900, name, initialPriceBps: 5000, collateralMint: DEVNET_MUSDC })]);
    await create(105n, "x".repeat(64));
    expect(decodeMarket((await chain.getAccountData(await marketPda(105n)))!).name).toBe("x".repeat(64));
    await expect(create(106n, "x".repeat(65))).rejects.toThrow();
    expect(await chain.getAccountData(await marketPda(106n))).toBeNull();
  });

  it("a zero-SOL Trader redeems pairs for $1 each on a market that is still unresolved two days later, and keeps the rest", async () => {
    const trader = await generateKeyPairSigner();
    await fundToken(trader.address, DEVNET_MUSDC, 100n * USDC);
    const startPinned = (await chain.getClockUnix()) + 330;
    const m = await keeper.createUpOrDown({ marketId: 107n, coin: "$TEST", startPinnedAt: startPinned, windowMin: 5 });
    await writeReading(m.market, startPinned, Array(30).fill(1_000_000n));
    await travelTo(startPinned);
    expect(await keeper.seed({ market: m.market, startPinnedAt: startPinned })).toEqual({ seeded: true });

    const port = rpcSimulationPort(URL);
    const common = { port, sponsor, market: m.market, creator: resolver.address, collateralMint: DEVNET_MUSDC, rpcUrl: URL, trustedRpcs: [URL], send: (_url: string, wire: string) => sendAndLand(wire) };
    const wallet = {
      account: { address: trader.address, chains: [DEVNET_CHAIN] },
      signTransaction: ({ transaction, chain }: { transaction: Uint8Array; chain: string }) => signAsTrader(trader, transaction, chain),
    };
    for (const [direction, dollars] of [["UsdcToYes", 6n], ["UsdcToNo", 5n]] as const) {
      await executeStreamTrade({ ...common, wallet, direction, amountIn: dollars * USDC, blockhash: await chain.getLatestBlockhash() });
    }
    const [yesMint, noMint] = await Promise.all([yesMintPda(m.market), noMintPda(m.market)]);
    const [yes, no, cash] = await Promise.all([yesMint, noMint, DEVNET_MUSDC].map(mint => balance(trader.address, mint)));
    const pairs = yes < no ? yes : no;
    expect(pairs).toBeGreaterThan(0n);
    expect(yes).not.toBe(no);

    // Nobody reports a result. Two days pass.
    await travelTo(m.endPinnedAt + 2 * 86_400);
    expect(decodeMarket((await chain.getAccountData(m.market))!).resolved).toBe(false);
    expect(await lamports(trader.address)).toBe(0n);
    const { unsignedWire, amount } = await prepareRedeemPairs(port, {
      signer: trader.address, feePayer: payer.address, market: m.market, collateralMint: DEVNET_MUSDC, blockhash: await chain.getLatestBlockhash(),
    });
    expect(amount).toBe(pairs);
    await sendAndLand(await coSignSponsoredTransaction({
      unsignedWire, trader: trader.address, payer: payer.address, sponsor,
      sign: (transaction, chain) => signAsTrader(trader, transaction, chain),
    }));
    expect(await balance(trader.address, DEVNET_MUSDC)).toBe(cash + pairs); // $1 a pair, both with 6 decimals
    expect(await balance(trader.address, yesMint)).toBe(yes - pairs);
    expect(await balance(trader.address, noMint)).toBe(no - pairs);
    expect(await lamports(trader.address)).toBe(0n);
  });

  describe("rent the sponsor did not pay", () => {
    /** A resolved market whose Trader set up their own YES account (unless told not to) before buying through the sponsor. */
    async function settledWithOwnYesAccount(marketId: bigint, ownYes = true) {
      const trader = await generateKeyPairSigner();
      await setAccount(trader.address, { lamports: 1_000_000_000, owner: SYSTEM, data: new Uint8Array() });
      await fundToken(trader.address, DEVNET_MUSDC, 100n * USDC);
      const startPinned = (await chain.getClockUnix()) + 330;
      const m = await keeper.createUpOrDown({ marketId, coin: "$TEST", startPinnedAt: startPinned, windowMin: 5 });
      await writeReading(m.market, startPinned, Array(30).fill(1_000_000n));
      await travelTo(startPinned);
      await keeper.seed({ market: m.market, startPinnedAt: startPinned });
      const [yesAta, noAta] = await Promise.all([yesMintPda(m.market), noMintPda(m.market)].map(async mint => tokenAta(trader.address, await mint)));
      if (ownYes) await rpcSender(URL, trader)([await createAtaIdempotentIx(trader.address, trader.address, await yesMintPda(m.market))]);
      await executeStreamTrade({
        port: rpcSimulationPort(URL), sponsor, market: m.market, creator: resolver.address, collateralMint: DEVNET_MUSDC, rpcUrl: URL, trustedRpcs: [URL],
        send: (_url, wire) => sendAndLand(wire), direction: "UsdcToYes", amountIn: 5n * USDC, blockhash: await chain.getLatestBlockhash(),
        wallet: { account: { address: trader.address, chains: [DEVNET_CHAIN] }, signTransaction: ({ transaction, chain }) => signAsTrader(trader, transaction, chain) },
      });
      await writeReading(m.market, m.endPinnedAt, Array(30).fill(1_250_000n));
      await travelTo(m.endPinnedAt + 5);
      await keeper.resolve({ market: m.market, startPinnedAt: startPinned, endPinnedAt: m.endPinnedAt });
      return { trader, market: m.market, yesAta, noAta };
    }
    const claim = async (trader: KeyPairSigner, market: Address, terms: Awaited<ReturnType<typeof claimTerms>>, blockhash?: string) => prepareClaim(rpcSimulationPort(URL), {
      signer: trader.address, feePayer: payer.address, market, collateralMint: DEVNET_MUSDC, blockhash: { ...await chain.getLatestBlockhash(), ...(blockhash && { blockhash }) }, terms,
    });
    const land = async (trader: KeyPairSigner, unsignedWire: string) => sendAndLand(await coSignSponsoredTransaction({
      unsignedWire, trader: trader.address, payer: payer.address, sponsor, sign: (transaction, chain) => signAsTrader(trader, transaction, chain),
    }));

    it("stays with the Trader, who gets their own account's rent and gives back only the sponsor's", async () => {
      const { trader, market, yesAta, noAta } = await settledWithOwnYesAccount(108n);
      const [yesRent, noRent, sol, sponsorSol] = await Promise.all([yesAta, noAta, trader.address, payer.address].map(lamports));
      const terms = await claimTerms(trader.address, market);
      expect(terms).toEqual({ missing: [], refundLamports: noRent });
      // A gateway that asked for everything would only take back what this claim releases; one lamport more is refused.
      await expect(claim(trader, market, { missing: [], refundLamports: yesRent + noRent + 1n })).rejects.toThrow(/would take SOL/);
      await land(trader, (await claim(trader, market, terms)).unsignedWire);
      expect(await lamports(trader.address)).toBe(sol + yesRent);
      expect(await lamports(payer.address)).toBe(sponsorSol + noRent - 2n * SIGNATURE_FEE);
    });

    it("does not block a zero-SOL Trader's claim when a stranger has sent their YES account a lamport", async () => {
      const { trader, market, yesAta, noAta } = await settledWithOwnYesAccount(110n, false);
      await setAccount(trader.address, { lamports: 0, owner: SYSTEM, data: new Uint8Array() });
      await setAccount(yesAta, { lamports: Number(await lamports(yesAta)) + 1, owner: TOKEN, data: (await chain.getAccountData(yesAta))! });
      const released = await lamports(yesAta) + await lamports(noAta);
      // A wallet may hold nothing or its rent minimum, but not one lamport.
      await expect(claim(trader, market, { missing: [], refundLamports: released - 1n })).rejects.toThrow(/InsufficientFundsForRent/);
      const terms = await claimTerms(trader.address, market);
      await land(trader, (await claim(trader, market, terms)).unsignedWire);
      expect(await lamports(trader.address)).toBe(await chain.getRent(0));
      expect(terms.refundLamports).toBe(released - await chain.getRent(0));
    });

    it("a second claim sent alongside the first cannot make the sponsor pay for new accounts", async () => {
      const { trader, market } = await settledWithOwnYesAccount(109n);
      const terms = await claimTerms(trader.address, market);
      // Another blockhash, so the second is a transaction of its own and not a duplicate of the first.
      const [first, second] = [await claim(trader, market, terms), await claim(trader, market, terms, (await generateKeyPairSigner()).address)];
      await land(trader, first.unsignedWire);
      const [sol, sponsorSol] = await Promise.all([trader.address, payer.address].map(lamports));
      await expect(claim(trader, market, terms)).rejects.toThrow(/Simulation failed/);
      await expect(land(trader, second.unsignedWire)).rejects.toThrow(/AccountNotInitialized/);
      expect(await Promise.all([trader.address, payer.address].map(lamports))).toEqual([sol, sponsorSol]);
      await expect(claimTerms(trader.address, market)).rejects.toThrow(/nothing to claim/);
    });
  });
});
