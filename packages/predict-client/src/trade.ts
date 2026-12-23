/**
 * Preparing a Stream trade. The ticket builds the exact unsigned transaction, simulates it,
 * and refuses to ask for a signature if the simulation errors. `min_output` comes from the
 * simulated output, never from the SDK's float estimate (which is display only).
 */
import {
  appendTransactionMessageInstructions,
  type Address,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type TransactionSigner,
} from "@solana/kit";
import { claimInstructions, type ClaimTerms } from "./claim.ts";
import { createAtaIdempotentIx, noMintPda, redeemPairIx, setComputeUnitLimitIx, swapIx, type SwapDirection, tokenAta, yesMintPda } from "./instructions.ts";
import { DEFAULT_TOLERANCE_BPS, minOutput } from "./rules.ts";
import { assertDistinctFeePayer } from "./sponsor.ts";

/** How the ticket sees the chain: reads and one simulation. A real adapter is `rpcSimulationPort`. */
export type SimulationPort = {
  getAccountData(a: Address): Promise<Uint8Array | null>;
  getLamports(a: Address): Promise<bigint>;
  /** Simulate an unsigned wire transaction (`sigVerify: false`) and return the post-state of `watch`. */
  simulate(
    wireBase64: string,
    watch: Address[],
  ): Promise<{ err: unknown | null; logs: string[]; unitsConsumed: number; accounts: (Uint8Array | null)[]; lamports: bigint[] }>;
};

export class TradeRefused extends Error {
  err: unknown;
  logs: string[];
  constructor(message: string, err: unknown, logs: string[]) {
    super(message);
    this.name = "TradeRefused";
    this.err = err;
    this.logs = logs;
  }
}

export type PreparedTrade = {
  /** The unsigned transaction, base64 wire format: what the wallet is asked to sign. */
  unsignedWire: string;
  /** Message bytes for wallets that sign messages rather than transactions. */
  messageBytes: Uint8Array;
  simulatedOutput: bigint;
  minOutput: bigint;
  unitsConsumed: number;
  accountKeys: Address[];
  /** The last block that can include the unsigned transaction. */
  lastValidBlockHeight: bigint;
};

export const tokenAmount = (d: Uint8Array | null) => (d && d.length >= 72 ? new DataView(d.buffer, d.byteOffset).getBigUint64(64, true) : 0n);

const reason = (err: unknown, logs: string[]) => {
  const last = [...logs].reverse().find(l => /log:|failed|Error/i.test(l)) ?? "";
  return `${typeof err === "string" ? err : JSON.stringify(err, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}${last ? ` (${last})` : ""}`;
};

export async function prepareTrade(
  port: SimulationPort,
  a: {
    signer: Pick<TransactionSigner, "address">;
    feePayer: Address;
    market: Address;
    creator: Address;
    collateralMint: Address;
    direction: SwapDirection;
    amountIn: bigint;
    toleranceBps?: number;
    /** Pass a function to have the transaction the wallet signs built on a blockhash fetched during the probe. */
    blockhash: Blockhash | (() => Promise<Blockhash>);
  },
): Promise<PreparedTrade> {
  const me = a.signer.address;
  assertDistinctFeePayer(a.feePayer, me);
  const yes = await yesMintPda(a.market);
  const no = await noMintPda(a.market);
  const outMint = a.direction === "UsdcToYes" ? yes : a.direction === "UsdcToNo" ? no : a.collateralMint;
  const outAta = await tokenAta(me, outMint);
  const before = tokenAmount(await port.getAccountData(outAta));

  if (a.amountIn <= 0n || a.amountIn > 0xffff_ffff_ffff_ffffn) throw new Error("Invalid Stream trade amount");
  if (a.toleranceBps !== undefined && (!Number.isInteger(a.toleranceBps) || a.toleranceBps < 0 || a.toleranceBps > 500)) {
    throw new Error("Invalid Stream slippage");
  }
  const setup = await setupAccounts(a.feePayer, me, a.collateralMint, yes, no);
  const getBlockhash = async () => (typeof a.blockhash === "function" ? a.blockhash() : a.blockhash);
  const build = async (min: bigint, blockhash: Blockhash) => buildUnsigned(a.feePayer, blockhash, [
    ...setup,
    await swapIx({ signer: me, market: a.market, direction: a.direction, amountIn: a.amountIn, minOutput: min, creator: a.creator, collateralMint: a.collateralMint }),
  ]);

  // 1. a probe with no bound, to learn what the chain would give right now
  const probe = await build(0n, await getBlockhash());
  const [p, blockhash] = await Promise.all([port.simulate(probe.wire, [outAta]), getBlockhash()]);
  if (p.err) throw new TradeRefused(`Simulation failed: ${reason(p.err, p.logs)}`, p.err, p.logs);
  const simulatedOutput = tokenAmount(p.accounts[0] ?? null) - before;
  if (simulatedOutput <= 0n) throw new TradeRefused("This trade would give you nothing.", null, p.logs);

  // 2. the exact transaction the wallet will be asked to sign, with the bound
  const min = minOutput(simulatedOutput, a.toleranceBps ?? DEFAULT_TOLERANCE_BPS);
  const final = await build(min, blockhash);
  const f = await port.simulate(final.wire, [outAta]);
  if (f.err) throw new TradeRefused(`Simulation failed: ${reason(f.err, f.logs)}`, f.err, f.logs);
  return { unsignedWire: final.wire, messageBytes: Uint8Array.from(final.tx.messageBytes), simulatedOutput, minOutput: min, unitsConsumed: f.unitsConsumed, accountKeys: final.keys, lastValidBlockHeight: blockhash.lastValidBlockHeight };
}

export type Blockhash = { blockhash: string; lastValidBlockHeight: bigint };

function buildUnsigned(payer: Address, blockhash: Blockhash, ixs: Instruction[]) {
  const tx = compileTransaction(pipe(
    createTransactionMessage({ version: 0 }),
    m => setTransactionMessageFeePayer(payer, m),
    m => setTransactionMessageLifetimeUsingBlockhash(blockhash as never, m),
    m => appendTransactionMessageInstructions(ixs, m),
  ));
  const keys = [...new Set(ixs.flatMap(i => [i.programAddress, ...(i.accounts ?? []).map(x => x.address)]))];
  return { tx, wire: getBase64EncodedWireTransaction(tx), keys };
}

/** The compute unit limit every sponsored Stream transaction sets. The Kora gateway bounds sponsored transactions by it. */
export const STREAM_TRADE_COMPUTE_UNITS = 1_400_000;

async function setupAccounts(payer: Address, me: Address, collateralMint: Address, yes: Address, no: Address): Promise<Instruction[]> {
  return [setComputeUnitLimitIx(STREAM_TRADE_COMPUTE_UNITS), ...await Promise.all([yes, no, collateralMint].map(mint => createAtaIdempotentIx(payer, me, mint)))];
}

type HolderRequest = { signer: Address; feePayer: Address; market: Address; collateralMint: Address; blockhash: Blockhash };

/** The usual setup followed by `action`, simulated. Returns the unsigned wire only if the simulation passes. */
async function prepareAction(port: SimulationPort, a: HolderRequest, action: Instruction): Promise<string> {
  assertDistinctFeePayer(a.feePayer, a.signer);
  const [yes, no] = await Promise.all([yesMintPda(a.market), noMintPda(a.market)]);
  const { wire } = buildUnsigned(a.feePayer, a.blockhash, [...await setupAccounts(a.feePayer, a.signer, a.collateralMint, yes, no), action]);
  const sim = await port.simulate(wire, [await tokenAta(a.signer, a.collateralMint)]);
  if (sim.err) throw new TradeRefused(`Simulation failed: ${reason(sim.err, sim.logs)}`, sim.err, sim.logs);
  return wire;
}

/**
 * A claim on the gateway's `terms`, simulated. `amount` is the Demo USDC the simulation pays. Refuses if the Trader
 * would end with less SOL than they have now, whatever the gateway asked for.
 */
export async function prepareClaim(port: SimulationPort, a: HolderRequest & { terms: ClaimTerms }): Promise<{ unsignedWire: string; amount: bigint }> {
  assertDistinctFeePayer(a.feePayer, a.signer);
  const cash = await tokenAta(a.signer, a.collateralMint);
  const [cashBefore, solBefore] = await Promise.all([port.getAccountData(cash).then(tokenAmount), port.getLamports(a.signer)]);
  const { wire } = buildUnsigned(a.feePayer, a.blockhash, await claimInstructions({ ...a, computeUnits: STREAM_TRADE_COMPUTE_UNITS }));
  const sim = await port.simulate(wire, [cash, a.signer]);
  if (sim.err) throw new TradeRefused(`Simulation failed: ${reason(sim.err, sim.logs)}`, sim.err, sim.logs);
  if (sim.lamports[1] === undefined || sim.lamports[1] < solBefore) throw new TradeRefused("This claim would take SOL from your wallet. Nothing was signed.", null, sim.logs);
  return { unsignedWire: wire, amount: tokenAmount(sim.accounts[0] ?? null) - cashBefore };
}

/** Redeems every pair the Trader holds: the smaller of their YES and NO balances. The rest of the larger side stays with them. */
export async function prepareRedeemPairs(port: SimulationPort, a: HolderRequest): Promise<{ unsignedWire: string; amount: bigint }> {
  const [yes, no] = await Promise.all([yesMintPda(a.market), noMintPda(a.market)].map(async mint => tokenAmount(await port.getAccountData(await tokenAta(a.signer, await mint)))));
  const amount = yes < no ? yes : no;
  if (amount <= 0n) throw new TradeRefused("You need both YES and NO shares to redeem a pair.", null, []);
  return { unsignedWire: await prepareAction(port, a, await redeemPairIx({ ...a, amount })), amount };
}
