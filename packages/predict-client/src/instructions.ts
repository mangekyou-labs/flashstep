/**
 * Instruction builders for the Predict program (the MIT pm-AMM at `GV1FMG…`), written from its
 * deployed IDL (`idl/pm_amm.json`, d5b407b). Hand-encoded, so there is no web3.js or Anchor client
 * in the bundle. `test/instructions.test.ts` checks every builder against the IDL.
 */
import {
  AccountRole,
  type Address,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  getU64Encoder,
  type Instruction,
} from "@solana/kit";

export const PREDICT_PROGRAM = address("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** Predict's mock USDC on devnet. Shown to Traders as Demo USDC. */
export const DEVNET_MUSDC = address("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
/** Predict's protocol DAO: half of every swap fee. Its token account must exist for a swap to land. */
export const PROTOCOL_DAO = address("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
export const METAPLEX_METADATA = address("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
/** Jito's don't-front marker: a read-only account whose key starts `jitodontfront` pins the transaction to bundle index 0. */
export const JITO_DONT_FRONT = address("jitodontfront111111111111111111111111111111");

export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const RENT = address("SysvarRent111111111111111111111111111111111");
const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");

const enc = getAddressEncoder();
const text = new TextEncoder();
const u64 = getU64Encoder();
const bytes = (...p: (Uint8Array | readonly number[])[]) => Uint8Array.from(p.flatMap(x => [...x]));
const i64 = (n: bigint | number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(n), true);
  return b;
};
const u16 = (n: number) => Uint8Array.of(n & 255, n >> 8);
const u32 = (n: number) => Uint8Array.of(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255);

const W = AccountRole.WRITABLE;
const R = AccountRole.READONLY;
const WS = AccountRole.WRITABLE_SIGNER;
const RS = AccountRole.READONLY_SIGNER;
const meta = (a: Address, role: AccountRole) => ({ address: a, role });

const DISC = {
  initialize_market: [35, 35, 189, 193, 155, 48, 170, 203],
  deposit_liquidity: [245, 99, 59, 25, 151, 71, 233, 249],
  swap: [248, 198, 158, 145, 225, 117, 135, 200],
  resolve_market: [155, 23, 80, 173, 46, 74, 23, 239],
  claim_winnings: [161, 215, 24, 59, 14, 236, 242, 221],
  redeem_pair: [157, 102, 125, 192, 31, 48, 165, 114],
} as const;

/* ---------- addresses ---------- */

const pda = async (seeds: Uint8Array[], program: Address = PREDICT_PROGRAM) => (await getProgramDerivedAddress({ programAddress: program, seeds }))[0];

export const marketPda = (marketId: bigint) => pda([text.encode("market"), u64.encode(marketId) as Uint8Array]);
export const yesMintPda = (market: Address) => pda([text.encode("yes_mint"), enc.encode(market) as Uint8Array]);
export const noMintPda = (market: Address) => pda([text.encode("no_mint"), enc.encode(market) as Uint8Array]);
export const vaultPda = (market: Address) => pda([text.encode("vault"), enc.encode(market) as Uint8Array]);
export const lpPositionPda = (market: Address, owner: Address) => pda([text.encode("lp"), enc.encode(market) as Uint8Array, enc.encode(owner) as Uint8Array]);
export const metadataPda = (mint: Address) =>
  pda([text.encode("metadata"), enc.encode(METAPLEX_METADATA) as Uint8Array, enc.encode(mint) as Uint8Array], METAPLEX_METADATA);
export const tokenAta = (owner: Address, mint: Address) =>
  pda([enc.encode(owner) as Uint8Array, enc.encode(TOKEN_PROGRAM) as Uint8Array, enc.encode(mint) as Uint8Array], ATA_PROGRAM);

/* ---------- helpers ---------- */

/** Create-idempotent: safe whether or not the account exists. */
export async function createAtaIdempotentIx(payer: Address, owner: Address, mint: Address): Promise<Instruction> {
  return {
    programAddress: ATA_PROGRAM,
    accounts: [meta(payer, WS), meta(await tokenAta(owner, mint), W), meta(owner, R), meta(mint, R), meta(SYSTEM_PROGRAM, R), meta(TOKEN_PROGRAM, R)],
    data: Uint8Array.of(1),
  };
}

/** SPL Token `Transfer` (no decimals check) of `amount` base units from one token account to another. */
export function tokenTransferIx(a: { source: Address; destination: Address; owner: Address; amount: bigint }): Instruction {
  return { programAddress: TOKEN_PROGRAM, accounts: [meta(a.source, W), meta(a.destination, W), meta(a.owner, RS)], data: bytes([3], u64.encode(a.amount) as Uint8Array) };
}

export function setComputeUnitLimitIx(units: number): Instruction {
  return { programAddress: COMPUTE_BUDGET, accounts: [], data: bytes([2], u32(units)) };
}

/* ---------- Predict ---------- */

export async function initializeMarketIx(a: {
  authority: Address;
  marketId: bigint;
  endTs: number;
  name: string;
  initialPriceBps: number;
  collateralMint: Address;
}): Promise<Instruction> {
  const market = await marketPda(a.marketId);
  const yes = await yesMintPda(market);
  const no = await noMintPda(market);
  const name = text.encode(a.name);
  return {
    programAddress: PREDICT_PROGRAM,
    accounts: [
      meta(a.authority, WS),
      meta(market, W),
      meta(a.collateralMint, R),
      meta(yes, W),
      meta(no, W),
      meta(await vaultPda(market), W),
      meta(await metadataPda(yes), W),
      meta(await metadataPda(no), W),
      meta(METAPLEX_METADATA, R),
      meta(SYSTEM_PROGRAM, R),
      meta(TOKEN_PROGRAM, R),
      meta(RENT, R),
    ],
    data: bytes(DISC.initialize_market, u64.encode(a.marketId) as Uint8Array, i64(a.endTs), u32(name.length), name, u16(a.initialPriceBps)),
  };
}

export async function depositLiquidityIx(a: { signer: Address; market: Address; amount: bigint; collateralMint: Address }): Promise<Instruction> {
  return {
    programAddress: PREDICT_PROGRAM,
    accounts: [
      meta(a.signer, WS),
      meta(a.market, W),
      meta(a.collateralMint, R),
      meta(await vaultPda(a.market), W),
      meta(await tokenAta(a.signer, a.collateralMint), W),
      meta(await lpPositionPda(a.market, a.signer), W),
      meta(SYSTEM_PROGRAM, R),
      meta(TOKEN_PROGRAM, R),
    ],
    data: bytes(DISC.deposit_liquidity, u64.encode(a.amount) as Uint8Array),
  };
}

export type SwapDirection = "UsdcToYes" | "UsdcToNo" | "YesToUsdc" | "NoToUsdc";
const DIRECTION: Record<SwapDirection, number> = { UsdcToYes: 0, UsdcToNo: 1, YesToUsdc: 2, NoToUsdc: 3 };

/**
 * `creator` is `market.authority`, who gets half the 2% fee. When the swapper is the creator the
 * account is omitted (Anchor's optional-account `None` is the program id). Ends with the
 * `jitodontfront` account unless `jitoDontFront` is false.
 */
export async function swapIx(a: {
  signer: Address;
  market: Address;
  direction: SwapDirection;
  amountIn: bigint;
  minOutput: bigint;
  creator: Address;
  collateralMint: Address;
  jitoDontFront?: boolean;
}): Promise<Instruction> {
  const yes = await yesMintPda(a.market);
  const no = await noMintPda(a.market);
  const creatorUsdc = a.creator === a.signer ? PREDICT_PROGRAM : await tokenAta(a.creator, a.collateralMint);
  const accounts = [
    meta(a.signer, WS),
    meta(a.market, W),
    meta(a.collateralMint, R),
    meta(yes, W),
    meta(no, W),
    meta(await vaultPda(a.market), W),
    meta(await tokenAta(a.signer, a.collateralMint), W),
    meta(await tokenAta(a.signer, yes), W),
    meta(await tokenAta(a.signer, no), W),
    meta(await tokenAta(PROTOCOL_DAO, a.collateralMint), W),
    meta(creatorUsdc, creatorUsdc === PREDICT_PROGRAM ? R : W),
    meta(TOKEN_PROGRAM, R),
  ];
  if (a.jitoDontFront !== false) accounts.push(meta(JITO_DONT_FRONT, R));
  return {
    programAddress: PREDICT_PROGRAM,
    accounts,
    data: bytes(DISC.swap, [DIRECTION[a.direction]], u64.encode(a.amountIn) as Uint8Array, u64.encode(a.minOutput) as Uint8Array),
  };
}

/** Authority only, from `end_ts`. `Yes` is 0 and `No` is 1 in Predict's `Side` enum. */
export async function resolveMarketIx(a: { signer: Address; market: Address; side: "Yes" | "No" }): Promise<Instruction> {
  return {
    programAddress: PREDICT_PROGRAM,
    accounts: [meta(a.signer, RS), meta(a.market, W)],
    data: bytes(DISC.resolve_market, [a.side === "Yes" ? 0 : 1]),
  };
}

type HolderIx = { signer: Address; market: Address; collateralMint: Address };

/** The IDL gives `claim_winnings` and `redeem_pair` the same accounts, in the same order with the same roles. */
async function burnBothSidesAccounts(a: HolderIx) {
  const yes = await yesMintPda(a.market);
  const no = await noMintPda(a.market);
  return [
    meta(a.signer, WS),
    meta(a.market, R),
    meta(a.collateralMint, R),
    meta(yes, W),
    meta(no, W),
    meta(await vaultPda(a.market), W),
    meta(await tokenAta(a.signer, yes), W),
    meta(await tokenAta(a.signer, no), W),
    meta(await tokenAta(a.signer, a.collateralMint), W),
    meta(TOKEN_PROGRAM, R),
  ];
}

/** Burns the Trader's YES and NO and pays 1 USDC per winning token. `amount` is ignored on chain. */
export async function claimWinningsIx(a: HolderIx): Promise<Instruction> {
  return { programAddress: PREDICT_PROGRAM, accounts: await burnBothSidesAccounts(a), data: bytes(DISC.claim_winnings, u64.encode(1n) as Uint8Array) };
}

/** Burns `amount` YES and `amount` NO and pays `amount` USDC, all in base units. Works whether or not the market is resolved. */
export async function redeemPairIx(a: HolderIx & { amount: bigint }): Promise<Instruction> {
  return { programAddress: PREDICT_PROGRAM, accounts: await burnBothSidesAccounts(a), data: bytes(DISC.redeem_pair, u64.encode(a.amount) as Uint8Array) };
}
