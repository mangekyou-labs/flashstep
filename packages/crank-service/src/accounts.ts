/** Decoders for the few on-chain accounts the Sampler reads. Bytes are untrusted: every read is bounds-checked. */
import { type Address, getAddressDecoder } from "@solana/kit";

const dec = getAddressDecoder();
const view = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);

export type Sample = { slot: number; timestamp: number; price: bigint };

/** `SampleLog`: disc 8, reading 32, Vec<Sample> (u32 length, then slot u64, timestamp i64, price u64). */
export function decodeSampleLog(d: Uint8Array): Sample[] {
  const v = view(d);
  const n = v.getUint32(40, true);
  if (d.length < 44 + n * 24) throw new Error("SampleLog account is shorter than its length says");
  return Array.from({ length: n }, (_, i) => {
    const o = 44 + i * 24;
    return { slot: Number(v.getBigUint64(o, true)), timestamp: Number(v.getBigInt64(o + 8, true)), price: v.getBigUint64(o + 16, true) };
  });
}

export type ReadingAccount = {
  market: Address;
  mint: Address;
  pinnedAt: number;
  openedBy: Address;
  finalized: boolean;
  samplesClosed: boolean;
  sampleCount: number;
  emptySlices: number;
  thin: boolean;
  medianPrice: bigint;
  supply: bigint;
  marketCapLamports: bigint | null;
  /** When it was finalized, by the chain's clock. Later than the pin by minutes or days if the Crank was down. */
  finalizedAt: number;
  pythPrice: bigint;
  pythExponent: number;
  pythPublishTime: number;
};

export function decodeReading(d: Uint8Array): ReadingAccount {
  const v = view(d);
  let o = 8;
  const key = () => dec.decode(d.subarray(o, (o += 32)));
  const market = key();
  const mint = key();
  const pinnedAt = Number(v.getBigInt64(o, true));
  o += 8;
  const openedBy = key();
  const finalized = d[o++] === 1;
  const samplesClosed = d[o++] === 1;
  const sampleCount = v.getUint16(o, true);
  o += 2;
  const emptySlices = d[o++];
  const thin = d[o++] === 1;
  const medianPrice = v.getBigUint64(o, true);
  o += 8;
  const supply = v.getBigUint64(o, true);
  o += 8;
  o += 2; // decimals, mint_authority_revoked
  const hasCap = d[o++] === 1;
  // An `Option` without a value is its flag alone, so a Reading with no cap is 8 bytes shorter from here.
  const cap = hasCap ? v.getBigUint64(o, true) : null;
  if (hasCap) o += 8;
  const finalizedAt = Number(v.getBigInt64(o, true));
  o += 8;
  const pythPrice = v.getBigInt64(o, true);
  o += 8;
  const pythExponent = v.getInt32(o, true);
  o += 4;
  const pythPublishTime = Number(v.getBigInt64(o, true));
  return { market, mint, pinnedAt, openedBy, finalized, samplesClosed, sampleCount, emptySlices, thin, medianPrice, supply, marketCapLamports: cap, finalizedAt, pythPrice, pythExponent, pythPublishTime };
}

/** Pump.fun bonding curve: `complete` flag at byte 48. */
export const curveIsComplete = (d: Uint8Array): boolean => d.length > 48 && d[48] === 1;

/** PumpSwap pool: base vault at 139, quote vault at 171. */
export function poolVaults(d: Uint8Array): [Address, Address] {
  if (d.length < 203) throw new Error("pool account is too short");
  return [dec.decode(d.subarray(139, 171)), dec.decode(d.subarray(171, 203))];
}

/** Pyth `PriceUpdateV2` (disc 8, write_authority 32, verification 1, feed 32, price, conf, expo, publish_time). */
export function decodePythUpdate(d: Uint8Array): { verified: boolean; feedHex: string; price: bigint; exponent: number; publishTime: number } | null {
  if (d.length < 8 + 32 + 1 + 32 + 8 + 8 + 4 + 8) return null;
  const v = view(d);
  const feed = d.subarray(41, 73);
  return {
    verified: d[40] === 1,
    feedHex: Buffer.from(feed).toString("hex"),
    price: v.getBigInt64(73, true),
    exponent: v.getInt32(89, true),
    publishTime: Number(v.getBigInt64(93, true)),
  };
}
