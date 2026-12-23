/** Addresses and instruction encoders for the Readings program, hand-written against its IDL. */
import { createHash } from "node:crypto";
import { AccountRole, type ReadonlyUint8Array, type Address, address, getAddressEncoder, getProgramDerivedAddress, type Instruction, type TransactionSigner } from "@solana/kit";

export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
export const COMPUTE_BUDGET_PROGRAM = address("ComputeBudget111111111111111111111111111111");
export const PUMP_PROGRAM = address("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
export const PUMP_AMM_PROGRAM = address("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
export const WSOL_MINT = address("So11111111111111111111111111111111111111112");
export const PYTH_RECEIVER = address("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
export const PYTH_PUSH_ORACLE = address("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
/** The Wormhole program the Pyth receiver takes its verified VAAs from. */
export const WORMHOLE_PROGRAM = address("HDwcJBJXjL9FpJ7UBsYBtaDjsBUhuLCUYoz3zr8SWWaQ");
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

/** Anchor's instruction discriminator. */
export const instructionTag = (name: string) => new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));
const concat = (...p: readonly ReadonlyUint8Array[]) => Uint8Array.from(p.flatMap(x => [...x]));
const acct = (a: Address, role: AccountRole) => ({ address: a, role });
const { READONLY, WRITABLE, READONLY_SIGNER, WRITABLE_SIGNER } = AccountRole;

type Ctx = { programId: Address; crank: Address } & ReadingKey;

export async function openReadingIx(c: Ctx): Promise<Instruction> {
  const a = await readingAddresses(c.programId, c);
  return {
    programAddress: c.programId,
    data: concat(instructionTag("open_reading"), enc.encode(c.market), i64le(c.pinnedAt)),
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
    data: instructionTag("record_sample"),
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
    data: instructionTag("finalize_reading"),
    accounts: [acct(a.reading, WRITABLE), acct(a.log, READONLY), acct(c.mint, READONLY), acct(pyth, READONLY)],
  };
}

/** `opener` opened the Reading and gets the rent back: another key than `crank` once the day's key has changed. */
export async function closeSamplesIx(c: Ctx & { opener: Address }): Promise<Instruction> {
  const a = await readingAddresses(c.programId, c);
  return {
    programAddress: c.programId,
    data: instructionTag("close_samples"),
    accounts: [
      acct(c.crank, READONLY_SIGNER),
      acct(a.config, READONLY),
      acct(a.reading, WRITABLE),
      acct(a.log, WRITABLE),
      acct(c.opener, WRITABLE),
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

/** An account that signs its own creation. Kit finds the signer on the account when it signs the message. */
const newAccount = (signer: TransactionSigner) => ({ address: signer.address, role: WRITABLE_SIGNER, signer });

/** `EncodedVaa` before its bytes: tag 8, status 1, write authority 32, version 1, length 4. */
export const ENCODED_VAA_HEADER = 46;

/** Creates an `EncodedVaa`, writes the signed message into it and has Wormhole verify it in full. */
export function verifyVaaIxs(a: { payer: Address; encodedVaa: TransactionSigner; vaa: Uint8Array; guardianSet: Address; rentLamports: bigint }): Instruction[] {
  const authority = acct(a.payer, WRITABLE_SIGNER);
  const encoded = acct(a.encodedVaa.address, WRITABLE);
  const wormhole = (name: string, rest: Uint8Array = new Uint8Array(), extra: ReturnType<typeof acct>[] = []): Instruction => ({
    programAddress: WORMHOLE_PROGRAM,
    accounts: [authority, encoded, ...extra],
    data: concat(instructionTag(name), rest),
  });
  return [
    {
      programAddress: SYSTEM_PROGRAM,
      accounts: [authority, newAccount(a.encodedVaa)],
      data: concat(u32le(0), u64le(a.rentLamports), u64le(ENCODED_VAA_HEADER + a.vaa.length), enc.encode(WORMHOLE_PROGRAM)),
    } as Instruction,
    wormhole("init_encoded_vaa"),
    wormhole("write_encoded_vaa", concat(u32le(0), u32le(a.vaa.length), a.vaa)),
    wormhole("verify_encoded_vaa_v1", undefined, [acct(a.guardianSet, READONLY)]),
  ];
}

/** Closes an `EncodedVaa`, returning its rent. */
export const closeEncodedVaaIx = (payer: Address, encodedVaa: Address): Instruction => ({
  programAddress: WORMHOLE_PROGRAM,
  accounts: [acct(payer, WRITABLE_SIGNER), acct(encodedVaa, WRITABLE)],
  data: instructionTag("close_encoded_vaa"),
});

/** Posts one price from a verified VAA into a new price account. `postParams` ends in the treasury id. */
export async function postPriceIx(a: { payer: Address; encodedVaa: Address; priceUpdate: TransactionSigner; postParams: Uint8Array }): Promise<Instruction> {
  return {
    programAddress: PYTH_RECEIVER,
    accounts: [
      acct(a.payer, WRITABLE_SIGNER),
      acct(a.encodedVaa, READONLY),
      acct(await pda(PYTH_RECEIVER, [text("config")]), READONLY),
      acct(await pda(PYTH_RECEIVER, [text("treasury"), a.postParams.slice(-1)]), WRITABLE),
      newAccount(a.priceUpdate),
      acct(SYSTEM_PROGRAM, READONLY),
      acct(a.payer, READONLY_SIGNER), // may close the price account
    ],
    data: concat(instructionTag("post_update"), a.postParams),
  } as Instruction;
}

/** Closes a price account we posted, returning its rent. */
export const reclaimPriceRentIx = (payer: Address, priceUpdate: Address): Instruction => ({
  programAddress: PYTH_RECEIVER,
  accounts: [acct(payer, WRITABLE_SIGNER), acct(priceUpdate, WRITABLE)],
  data: instructionTag("reclaim_rent"),
});
