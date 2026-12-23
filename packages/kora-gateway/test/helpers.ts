import {
  address, type Address, type Blockhash, generateKeyPairSigner, getBase64EncodedWireTransaction, getTransactionDecoder, partiallySignTransaction,
  type KeyPairSigner,
} from "@solana/kit";
import { type ClaimTerms, FAUCET_DEMO_MINT, prepareClaim, prepareRedeemPairs, STREAM_TRADE_COMPUTE_UNITS, prepareTrade, type SimulationPort, type SwapDirection, tokenAta, noMintPda, yesMintPda } from "@flashstep/predict-client";
import type { StreamMarket } from "../src/vet.ts";

/** The Phase 1 Demo USDC mint. The gateway takes it from config, so tests pass it in like the operator would. */
export const DEMO_MINT = FAUCET_DEMO_MINT;
export const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as Blockhash, lastValidBlockHeight: 100n };

const tokenBytes = (amount: bigint) => {
  const b = new Uint8Array(165);
  new DataView(b.buffer).setBigUint64(64, amount, true);
  return b;
};

/** A chain that pays 2 outputs per input and never fails: enough to make the real builders produce the real transaction. */
export const port: SimulationPort = {
  async getAccountData() {
    return tokenBytes(0n);
  },
  getLamports: async () => 0n,
  async simulate(wire) {
    const raw = Buffer.from(wire, "base64");
    const at = raw.toString("hex").indexOf("f8c69e91e17587c8");
    const amountIn = at < 0 ? 0n : raw.readBigUInt64LE(at / 2 + 9);
    return { err: null, logs: [], unitsConsumed: 150_000, accounts: [tokenBytes(amountIn * 2n)], lamports: [0n, 0n] };
  },
};

/** The rent of both outcome accounts, as Devnet charged it on 2026-12-22. */
export const TERMS: ClaimTerms = { missing: [], refundLamports: 1_508_950n };

export async function world() {
  const [payer, trader, authority, market] = await Promise.all(Array.from({ length: 4 }, () => generateKeyPairSigner()));
  const stream = (over: Partial<StreamMarket> = {}): StreamMarket => ({
    market: market.address, authority: authority.address, collateralMint: DEMO_MINT, resolved: false, endTs: 2_000_000_000, ...over,
  });
  const sign = async (unsignedWire: string, signer: KeyPairSigner = trader) =>
    getBase64EncodedWireTransaction(await partiallySignTransaction([signer.keyPair], getTransactionDecoder().decode(Buffer.from(unsignedWire, "base64"))));
  const trade = async (direction: SwapDirection = "UsdcToYes", over: { feePayer?: Address; amountIn?: bigint } = {}) =>
    (await prepareTrade(port, {
      signer: trader, feePayer: over.feePayer ?? payer.address, market: market.address, creator: authority.address, collateralMint: DEMO_MINT,
      direction, amountIn: over.amountIn ?? 5_000_000n, blockhash: BLOCKHASH,
    })).unsignedWire;
  const claim = async (terms = TERMS) =>
    (await prepareClaim(port, { signer: trader.address, feePayer: payer.address, market: market.address, collateralMint: DEMO_MINT, blockhash: BLOCKHASH, terms })).unsignedWire;
  /** A redemption of `amount` pairs from the real builder, which takes the amount from the balances it reads. */
  const redeem = async (amount: bigint) =>
    (await prepareRedeemPairs({ ...port, getAccountData: async () => tokenBytes(amount) }, { signer: trader.address, feePayer: payer.address, market: market.address, collateralMint: DEMO_MINT, blockhash: BLOCKHASH })).unsignedWire;
  /** What the gateway reads on chain: the Trader's YES and NO, and nothing in any other account. */
  const holding = async (yes: bigint, no: bigint) => {
    const [yesAta, noAta] = await Promise.all([yesMintPda(market.address), noMintPda(market.address)].map(async m => tokenAta(trader.address, await m)));
    return async (a: Address) => (a === yesAta ? yes : a === noAta ? no : 0n);
  };
  const ctx = (markets: StreamMarket[] = [stream()]) => ({
    payer: payer.address,
    collateralMint: DEMO_MINT,
    wallets: [trader.address] as string[],
    maxComputeUnits: STREAM_TRADE_COMPUTE_UNITS,
    allowMemo: false,
    findMarket: async (a: Address) => markets.find(m => m.market === a) ?? null,
    tokenBalance: async (_a: Address) => 0n,
    claimTerms: async (_trader: Address, _market: Address) => TERMS,
    now: 1_000,
  });
  return { payer, trader, authority, market, stream, sign, trade, claim, redeem, holding, ctx };
}

import {
  AccountRole, appendTransactionMessageInstructions, compileTransaction, createTransactionMessage, type Instruction, pipe,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";

export const SYSTEM = address("11111111111111111111111111111111");

/** Any transaction at all, signed by whoever is listed. For building what the gateway must refuse. */
export async function custom(a: { payer: Address; ixs: Instruction[]; signers?: KeyPairSigner[]; version?: 0 | "legacy"; blockhash?: Blockhash; transform?: (m: any) => any }) {
  const tx = compileTransaction(pipe(
    createTransactionMessage({ version: a.version ?? 0 }),
    m => setTransactionMessageFeePayer(a.payer, m),
    m => setTransactionMessageLifetimeUsingBlockhash({ blockhash: a.blockhash ?? BLOCKHASH.blockhash, lastValidBlockHeight: 0n }, m),
    m => appendTransactionMessageInstructions(a.ixs, m),
    m => (a.transform ? a.transform(m) : m),
  ));
  const present = (a.signers ?? []).filter(s => s.address in tx.signatures);
  const signed = present.length ? await partiallySignTransaction(present.map(s => s.keyPair), tx) : tx;
  return getBase64EncodedWireTransaction(signed);
}

export const transferFrom = (from: Address, to: Address, lamports: bigint): Instruction => {
  const data = new Uint8Array(12);
  new DataView(data.buffer).setUint32(0, 2, true);
  new DataView(data.buffer).setBigUint64(4, lamports, true);
  return { programAddress: SYSTEM, accounts: [{ address: from, role: AccountRole.WRITABLE_SIGNER }, { address: to, role: AccountRole.WRITABLE }], data };
};

/** An instruction that makes the Trader a signer, so a hand-built transaction has the usual two signers. */
export const traderSigns = (trader: Address): Instruction => ({ programAddress: address("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"), accounts: [{ address: trader, role: AccountRole.WRITABLE_SIGNER }], data: new Uint8Array() });
