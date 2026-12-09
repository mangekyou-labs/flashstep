/**
 * Instruction builders for the Streamer-signed opening on the Predict fork (`predict_fork`):
 * `advance_rent` then `open_market`, in one transaction, signed by the Streamer's wallet with
 * Kora as the fee payer. A mirrored pair is `advance_rent(2)` followed by the Low and High
 * `open_market` instructions. Hand-encoded from the program's accounts and args (Borsh).
 */
import { AccountRole, type Address, address, getAddressEncoder, getProgramDerivedAddress, type Instruction } from "@solana/kit";

/** The dev program ID; mint real IDs per cluster. */
export const FORK_PROGRAM = address("NAPdmzere4epmLakZ3YvRtxwpPdGdfvnxxEEJxpbaBs");
const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const INSTRUCTIONS_SYSVAR = address("Sysvar1nstructions1111111111111111111111111");

/** The menu, in the program's enum order. */
export const FORK_MENU = ["UpDown5", "UpDown15", "Pair20Low", "Pair20High", "Pair50Low", "Pair50High"] as const;
export type ForkMenu = (typeof FORK_MENU)[number];

const text = new TextEncoder();
const enc = getAddressEncoder();
const W = AccountRole.WRITABLE, R = AccountRole.READONLY, WS = AccountRole.WRITABLE_SIGNER;
const meta = (a: Address, role: AccountRole) => ({ address: a, role });
const pda = async (...seeds: Uint8Array[]) => (await getProgramDerivedAddress({ programAddress: FORK_PROGRAM, seeds }))[0];
const key = (a: Address) => enc.encode(a) as Uint8Array;
const le = (n: bigint | number, bytes: number) => {
  const b = new Uint8Array(bytes);
  let v = BigInt.asUintN(bytes * 8, BigInt(n));
  for (let i = 0; i < bytes; i++, v >>= 8n) b[i] = Number(v & 255n);
  return b;
};
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap(x => [...x]));

/** Anchor's instruction discriminator: the first 8 bytes of sha256("global:<name>"). */
export async function discriminator(name: string): Promise<Uint8Array> {
  const h = await crypto.subtle.digest("SHA-256", text.encode(`global:${name}`));
  return new Uint8Array(h).slice(0, 8);
}

export const forkPdas = {
  vault: () => pda(text.encode("vault_state")),
  vaultUsdc: () => pda(text.encode("vault_usdc")),
  rentPool: () => pda(text.encode("rent_pool")),
  streamer: (wallet: Address) => pda(text.encode("streamer"), key(wallet)),
  coinBook: (mint: Address) => pda(text.encode("coin"), key(mint)),
  market: (id: bigint) => pda(text.encode("market"), le(id, 8)),
};

export async function advanceRentIx(a: { streamer: Address; mint: Address; legs: 1 | 2 }): Promise<Instruction> {
  return {
    programAddress: FORK_PROGRAM,
    accounts: [
      meta(a.streamer, WS),
      meta(await forkPdas.streamer(a.streamer), R),
      meta(await forkPdas.rentPool(), W),
      meta(await forkPdas.coinBook(a.mint), R),
      meta(INSTRUCTIONS_SYSVAR, R),
    ],
    data: cat(await discriminator("advance_rent"), Uint8Array.of(a.legs)),
  };
}

export type OpenMarketParams = {
  streamer: Address;
  mint: Address;
  collateralMint: Address;
  startReading: Address;
  marketId: bigint;
  name: string;
  menu: ForkMenu;
  /** The market id the Readings are filed under: the same id, or the Low leg's id for a High leg. */
  readingId: bigint;
  startPinnedAt: number;
  /** Lamports of market cap; 0 for Up or down. */
  thresholdLamports: bigint;
  /** 0 for Up or down; 1000 to 9000 for a pair leg. */
  initialPriceBps: number;
};

export async function openMarketIx(p: OpenMarketParams): Promise<Instruction> {
  const market = await forkPdas.market(p.marketId);
  const m = key(market);
  const vault = await forkPdas.vault();
  const name = text.encode(p.name);
  const data = cat(
    await discriminator("open_market"),
    le(p.marketId, 8),
    le(name.length, 4),
    name,
    Uint8Array.of(FORK_MENU.indexOf(p.menu)),
    le(p.readingId, 8),
    le(p.startPinnedAt, 8),
    le(p.thresholdLamports, 8),
    le(p.initialPriceBps, 2),
  );
  const t = text.encode.bind(text);
  return {
    programAddress: FORK_PROGRAM,
    accounts: [
      meta(p.streamer, WS),
      meta(await forkPdas.streamer(p.streamer), W),
      meta(vault, W),
      meta(await forkPdas.vaultUsdc(), W),
      meta(await forkPdas.coinBook(p.mint), W),
      meta(await pda(t("vmkt"), m), W),
      meta(market, W),
      meta(p.collateralMint, R),
      meta(await pda(t("yes_mint"), m), W),
      meta(await pda(t("no_mint"), m), W),
      meta(await pda(t("vault"), m), W),
      meta(await pda(t("fee_vault"), m), W),
      meta(await pda(t("vyes"), m), W),
      meta(await pda(t("vno"), m), W),
      meta(await pda(t("lp"), m, key(vault)), W),
      meta(p.startReading, R),
      meta(INSTRUCTIONS_SYSVAR, R),
      meta(SYSTEM_PROGRAM, R),
      meta(TOKEN_PROGRAM, R),
    ],
    data,
  };
}

/** Compute budget the opening needs (seed deposit's solver): set the limit to this. */
export const OPEN_CU_LIMIT = 1_400_000;

/** The instructions of one opening, in order: a single market, or a pair's Low then High. */
export async function openInstructions(legs: OpenMarketParams[]): Promise<Instruction[]> {
  const [first] = legs;
  return [await advanceRentIx({ streamer: first.streamer, mint: first.mint, legs: legs.length === 2 ? 2 : 1 }), ...(await Promise.all(legs.map(openMarketIx)))];
}
