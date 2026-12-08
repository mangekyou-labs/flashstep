/** Addresses and instruction encoders for the Readings program, hand-written against its IDL. */
import { createHash } from "node:crypto";
import { AccountRole, type ReadonlyUint8Array, type Address, address, getAddressEncoder, getProgramDerivedAddress, type Instruction } from "@solana/kit";

export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
export const COMPUTE_BUDGET_PROGRAM = address("ComputeBudget111111111111111111111111111111");
export const PUMP_PROGRAM = address("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
export const PUMP_AMM_PROGRAM = address("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
export const WSOL_MINT = address("So11111111111111111111111111111111111111112");
export const PYTH_RECEIVER = address("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
export const PYTH_PUSH_ORACLE = address("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
export const PYTH_SOL_USD_FEED_HEX = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

const enc = getAddressEncoder();
const text = (s: string) => new TextEncoder().encode(s);
const i64le = (n: number | bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(n), true);
  return b;
};
const pda = async (programAddress: Address, seeds: ReadonlyUint8Array[]) =>
  (await getProgramDerivedAddress({ programAddress, seeds }))[0];

export type ReadingKey = { market: Address; mint: Address; pinnedAt: number };

/** The program's addresses for a Reading, from a program id. */
export async function readingAddresses(programId: Address, r: Pick<ReadingKey, "market" | "pinnedAt">) {
  const config = await pda(programId, [text("config")]);
  const reading = await pda(programId, [text("reading"), enc.encode(r.market), i64le(r.pinnedAt)]);
  const log = await pda(programId, [text("samples"), enc.encode(reading)]);
  return { config, reading, log };
}

export const curveAddress = (mint: Address) => pda(PUMP_PROGRAM, [text("bonding-curve"), enc.encode(mint)]);

export async function canonicalPoolAddress(mint: Address): Promise<Address> {
  const auth = await pda(PUMP_PROGRAM, [text("pool-authority"), enc.encode(mint)]);
  return pda(PUMP_AMM_PROGRAM, [
    text("pool"),
    new Uint8Array([0, 0]),
    enc.encode(auth),
    enc.encode(mint),
    enc.encode(WSOL_MINT),
  ]);
}

/** Pyth's sponsored SOL/USD price feed account (shard 0), kept fresh by Pyth. */
export const sponsoredSolUsdFeed = () =>
  pda(PYTH_PUSH_ORACLE, [new Uint8Array([0, 0]), Uint8Array.from(Buffer.from(PYTH_SOL_USD_FEED_HEX, "hex"))]);

const disc = (name: string) => new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));
const concat = (...p: readonly ReadonlyUint8Array[]) => Uint8Array.from(p.flatMap(x => [...x]));
const acct = (a: Address, role: AccountRole) => ({ address: a, role });
const { READONLY, WRITABLE, READONLY_SIGNER, WRITABLE_SIGNER } = AccountRole;

type Ctx = { programId: Address; crank: Address } & ReadingKey;

export async function openReadingIx(c: Ctx): Promise<Instruction> {
  const a = await readingAddresses(c.programId, c);
  return {
    programAddress: c.programId,
    data: concat(disc("open_reading"), enc.encode(c.market), i64le(c.pinnedAt)),
    accounts: [
      acct(c.crank, WRITABLE_SIGNER),
      acct(a.config, READONLY),
      acct(c.mint, READONLY),
      acct(a.reading, WRITABLE),
      acct(a.log, WRITABLE),
      acct(SYSTEM_PROGRAM, READONLY),
    ],
  };
}

/** `poolVaults` are the pool's `[base_vault, quote_vault]`, needed only when the venue is the pool. */
export async function recordSampleIx(c: Ctx, venue: Address, poolVaults: readonly Address[] = []): Promise<Instruction> {
  const a = await readingAddresses(c.programId, c);
  return {
    programAddress: c.programId,
    data: disc("record_sample"),
    accounts: [
      acct(c.crank, READONLY_SIGNER),
      acct(a.config, READONLY),
      acct(a.reading, READONLY),
      acct(a.log, WRITABLE),
      acct(c.mint, READONLY),
      acct(venue, READONLY),
      ...poolVaults.map(v => acct(v, READONLY)),
    ],
  };
}

export async function finalizeReadingIx(c: Omit<Ctx, "crank">, pyth: Address): Promise<Instruction> {
  const a = await readingAddresses(c.programId, c);
  return {
    programAddress: c.programId,
    data: disc("finalize_reading"),
    accounts: [acct(a.reading, WRITABLE), acct(a.log, READONLY), acct(c.mint, READONLY), acct(pyth, READONLY)],
  };
}

export async function closeSamplesIx(c: Ctx): Promise<Instruction> {
  const a = await readingAddresses(c.programId, c);
  return {
    programAddress: c.programId,
    data: disc("close_samples"),
    accounts: [
      acct(c.crank, READONLY_SIGNER),
      acct(a.config, READONLY),
      acct(a.reading, WRITABLE),
      acct(a.log, WRITABLE),
      acct(c.crank, WRITABLE), // the opener gets the rent back; the crank opened it
    ],
  };
}

const u32le = (n: number) => Uint8Array.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
const u64le = (n: number | bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};
export const setComputeUnitLimitIx = (units: number): Instruction => ({
  programAddress: COMPUTE_BUDGET_PROGRAM,
  accounts: [],
  data: concat(Uint8Array.of(2), u32le(units)),
});
export const setComputeUnitPriceIx = (microLamports: number | bigint): Instruction => ({
  programAddress: COMPUTE_BUDGET_PROGRAM,
  accounts: [],
  data: concat(Uint8Array.of(3), u64le(microLamports)),
});
