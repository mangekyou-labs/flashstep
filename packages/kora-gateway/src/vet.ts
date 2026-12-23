/**
 * What the gateway lets Kora pay for. A transaction passes only if it is, byte for byte, what the real Game Day
 * builders (`@flashstep/predict-client`) produce for the Trader's own accounts on a current Stream market: the variable
 * parts (Trader, market, amounts, compute limit, blockhash) are read out of the message, the whole message is rebuilt
 * from them, and the two must be identical. Order, signers, account roles and lookup tables all fall out of that.
 */
import {
  type Address, AccountRole, address, appendTransactionMessageInstructions, type Blockhash, compileTransaction,
  createTransactionMessage, getBase64Encoder, getCompiledTransactionMessageDecoder, getPublicKeyFromAddress,
  getTransactionDecoder, type Instruction, pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  verifySignature,
} from "@solana/kit";
import {
  claimInstructions, type ClaimTerms, createAtaIdempotentIx, noMintPda, PREDICT_PROGRAM, redeemPairIx, setComputeUnitLimitIx, swapIx, type SwapDirection, tokenAta, yesMintPda,
} from "@flashstep/predict-client";

/** A market the gateway knows to be a current Stream market, as read from the chain. */
export type StreamMarket = { market: Address; authority: Address; collateralMint: Address; resolved: boolean; endTs: number };

export type VetContext = {
  /** The pinned Kora fee payer. */
  payer: Address;
  /** The signed-in user's own wallets. The Trader must be one of them. */
  wallets: readonly string[];
  collateralMint: Address;
  maxComputeUnits: number;
  /** Narrow allowance for the dev-only `/dev/privy-check` Memo. Off by default. */
  allowMemo: boolean;
  /** `null` unless the address is a current Stream market (and its authority is an expected one). */
  findMarket(market: Address): Promise<StreamMarket | null>;
  /** Base units a token account holds on chain, 0 if it does not exist. Read only for a pair redemption. */
  tokenBalance(tokenAccount: Address): Promise<bigint>;
  /** What a claim must look like, and what it gives back. Throws, in words for the Trader, if there is no claim to make. */
  claimTerms(trader: Address, market: Address): Promise<ClaimTerms>;
  /** Unix seconds. Buys and sells stop at the market's end, and redemptions start there. */
  now: number;
};

export type Vetted =
  /** `atas` are the Trader token accounts the transaction would create, at the sponsor's expense, if they do not exist yet. */
  | { ok: true; kind: "buy" | "sell" | "claim" | "redeem"; trader: Address; market: Address; maxLamports: bigint; atas: Address[] }
  | { ok: true; kind: "memo"; trader: Address; maxLamports: bigint }
  /** `notLinked`: the Trader is not one of the user's own wallets. */
  | { ok: false; reason: string; notLinked?: true };

/** Network fee for two signatures, and the rent of three standard token accounts (165 bytes, 2,039,280 lamports each). */
export const SIGNATURE_FEE_LAMPORTS = 5_000n;
export const ATA_RENT_LAMPORTS = 2_039_280n;
export const MEMO_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const PRIVY_CHECK_MEMO = "privy+kora check";

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
const DISC_SWAP = Uint8Array.of(248, 198, 158, 145, 225, 117, 135, 200);
const DISC_CLAIM = Uint8Array.of(161, 215, 24, 59, 14, 236, 242, 221);
const DISC_REDEEM = Uint8Array.of(157, 102, 125, 192, 31, 48, 165, 114);
const DIRECTIONS: SwapDirection[] = ["UsdcToYes", "UsdcToNo", "YesToUsdc", "NoToUsdc"];

const startsWith = (data: ArrayLike<number>, prefix: Uint8Array) => prefix.every((b, i) => data[i] === b);
const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);
const no = (reason: string): Vetted => ({ ok: false, reason });

function compile(payer: Address, blockhash: string, ixs: Instruction[]) {
  return compileTransaction(pipe(
    createTransactionMessage({ version: 0 }),
    m => setTransactionMessageFeePayer(payer, m),
    m => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash as Blockhash, lastValidBlockHeight: 0n }, m),
    m => appendTransactionMessageInstructions(ixs, m),
  )).messageBytes;
}

type Decoded = {
  tx: ReturnType<ReturnType<typeof getTransactionDecoder>["decode"]>;
  trader: Address;
  ixs: { program: Address; accounts: Address[]; data: Uint8Array }[];
  blockhash: string;
};

/** Step 1: the envelope. Version, signers, fee payer and the Trader's signature; nothing about what the instructions do. */
async function decode(wire: string, ctx: VetContext): Promise<Decoded | Vetted> {
  const tx = getTransactionDecoder().decode(Uint8Array.from(getBase64Encoder().encode(wire)));
  const m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (m.version !== 0) return no("only v0 transactions are sponsored");
  if (m.addressTableLookups?.length) return no("lookup tables are not sponsored");
  const keys = m.staticAccounts;
  if (m.header.numSignerAccounts !== 2) return no("the transaction must have exactly two signers: the sponsor and the Trader");
  if (keys[0] !== ctx.payer) return no("the fee payer is not the sponsor's pinned key");
  const trader = keys[1];
  const traderSignature = tx.signatures[trader];
  if (!traderSignature || !await verifySignature(await getPublicKeyFromAddress(trader), traderSignature, tx.messageBytes)) {
    return no("the Trader's signature is missing or wrong");
  }
  if (tx.signatures[ctx.payer]) return no("the transaction must not be signed by the sponsor yet");
  const ixs = m.instructions.map(ix => ({ program: keys[ix.programAddressIndex], accounts: (ix.accountIndices ?? []).map(i => keys[i]), data: Uint8Array.from(ix.data ?? []) }));
  return { tx, trader, ixs, blockhash: m.lifetimeToken };
}

/** Step 2: the dev-only Privy check Memo, allowed only when configured and only in its exact form. */
function vetMemo({ tx, trader, blockhash }: Decoded, ctx: VetContext): Vetted {
  if (!ctx.allowMemo) return no("memo transactions are not sponsored here");
  const expected = compile(ctx.payer, blockhash, [{
    programAddress: MEMO_PROGRAM,
    accounts: [{ address: trader, role: AccountRole.READONLY_SIGNER }],
    data: new TextEncoder().encode(PRIVY_CHECK_MEMO),
  }]);
  return sameBytes(expected, tx.messageBytes) ? { ok: true, kind: "memo", trader, maxLamports: 2n * SIGNATURE_FEE_LAMPORTS } : no("only the Privy check memo is sponsored");
}

/** Step 3: a Predict buy, sell, claim or pair redemption, rebuilt with the real builders and compared byte for byte. */
async function vetPredict({ tx, trader, ixs, blockhash }: Decoded, ctx: VetContext): Promise<Vetted> {
  // The rebuilt message settles the order and number of instructions. This only finds the one that says what it is.
  const predict = ixs.find(ix => ix.program === PREDICT_PROGRAM);
  if (!predict) return no("the transaction is not a Predict buy, sell, claim or pair redemption");
  const [limit] = ixs;
  if (limit.program !== COMPUTE_BUDGET || limit.data.length !== 5 || limit.data[0] !== 2) return no("the first instruction must set the compute unit limit");
  const units = new DataView(limit.data.buffer, limit.data.byteOffset).getUint32(1, true);
  if (units > ctx.maxComputeUnits) return no("the compute unit limit is above the allowed bound");

  const marketAddress = predict.accounts[1];
  const market = marketAddress ? await ctx.findMarket(marketAddress).catch(() => undefined) : null;
  if (market === undefined) return no("the market could not be read, try again");
  // Defence in depth: the catalog already refuses other collateral, and the rebuilt message below is pinned to ctx.collateralMint.
  if (!market || market.collateralMint !== ctx.collateralMint) return no("the market is not a current Stream market");

  const [yesMint, noMint] = await Promise.all([yesMintPda(market.market), noMintPda(market.market)]);
  const setup = [setComputeUnitLimitIx(units), ...await Promise.all([yesMint, noMint, ctx.collateralMint].map(mint => createAtaIdempotentIx(ctx.payer, trader, mint)))];

  let kind: "buy" | "sell" | "claim" | "redeem";
  let pairs = 0n;
  let expectedIxs: Instruction[];
  if (startsWith(predict.data, DISC_SWAP)) {
    if (predict.data.length !== 25) return no("the swap data is malformed");
    const direction = DIRECTIONS[predict.data[8]];
    if (!direction) return no("the swap direction is unknown");
    if (market.resolved || ctx.now >= market.endTs) return no("this market no longer takes trades");
    const view = new DataView(predict.data.buffer, predict.data.byteOffset);
    kind = direction.startsWith("Usdc") ? "buy" : "sell";
    expectedIxs = [...setup, await swapIx({
      signer: trader, market: market.market, direction, amountIn: view.getBigUint64(9, true), minOutput: view.getBigUint64(17, true),
      creator: market.authority, collateralMint: ctx.collateralMint,
    })];
  } else if (startsWith(predict.data, DISC_CLAIM)) {
    if (!market.resolved) return no("this market is not resolved, so there is nothing to claim");
    kind = "claim";
    const terms = await ctx.claimTerms(trader, market.market).catch((e: Error) => e);
    if (terms instanceof Error) return no(terms.message);
    expectedIxs = await claimInstructions({ signer: trader, feePayer: ctx.payer, market: market.market, collateralMint: ctx.collateralMint, computeUnits: units, terms });
  } else if (startsWith(predict.data, DISC_REDEEM)) {
    if (predict.data.length !== 16) return no("the redemption data is malformed");
    if (market.resolved) return no("this market is resolved, so claim instead of redeeming pairs");
    if (ctx.now < market.endTs) return no("this market has not ended, so its pairs cannot be redeemed yet");
    pairs = new DataView(predict.data.buffer, predict.data.byteOffset).getBigUint64(8, true);
    if (pairs === 0n) return no("a redemption must be of at least one base unit");
    kind = "redeem";
    expectedIxs = [...setup, await redeemPairIx({ signer: trader, market: market.market, collateralMint: ctx.collateralMint, amount: pairs })];
  } else {
    return no("only swap, claim_winnings and redeem_pair are sponsored");
  }

  const expected = compile(ctx.payer, blockhash, expectedIxs);
  if (!sameBytes(expected, tx.messageBytes)) return no("the transaction is not the exact transaction the Game Day builders produce for this Trader");
  const atas = await Promise.all([yesMint, noMint, ctx.collateralMint].map(mint => tokenAta(trader, mint)));
  if (kind === "redeem") {
    const held = await Promise.all([atas[0], atas[1]].map(a => ctx.tokenBalance(a))).catch(() => null);
    if (!held) return no("the Trader's balances could not be read, try again");
    if (held.some(balance => pairs > balance)) return no("the redemption is for more pairs than the Trader holds");
  }
  return { ok: true, kind, trader, market: market.market, maxLamports: 2n * SIGNATURE_FEE_LAMPORTS + 3n * ATA_RENT_LAMPORTS, atas };
}

export async function vetTransaction(wire: string, ctx: VetContext): Promise<Vetted> {
  try {
    const d = await decode(wire, ctx);
    if ("ok" in d) return d;
    // Before anything is read from the chain, so nobody can have the gateway look up another Trader.
    if (!ctx.wallets.includes(d.trader)) return { ok: false, reason: "the Trader is not a wallet of the signed-in user", notLinked: true };
    return d.ixs.some(ix => ix.program === MEMO_PROGRAM) ? vetMemo(d, ctx) : await vetPredict(d, ctx);
  } catch (e) {
    return no(`could not read the transaction: ${(e as Error).message}`);
  }
}
