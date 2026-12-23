import { type Address, address, getAddressEncoder } from "@solana/kit";
import type { Chain, Endpoint } from "../src/chain.ts";

const enc = getAddressEncoder();

/** Bytes of a `Reading` account as the program lays them out. */
export function encodeReading(o: { market: Address; mint: Address; pinnedAt: number; opener: Address; finalized?: boolean; closed?: boolean; samples?: number; thin?: boolean; median?: bigint; cap?: bigint; finalizedAt?: number; pyth?: { price: bigint; exponent: number } }): Uint8Array {
  const b = new Uint8Array(8 + 32 + 32 + 8 + 32 + 2 + 2 + 1 + 1 + 8 + 8 + 2 + 1 + 8 + 8 + 8 + 4 + 8 + 2);
  const v = new DataView(b.buffer);
  let p = 8;
  b.set(enc.encode(o.market), p), (p += 32);
  b.set(enc.encode(o.mint), p), (p += 32);
  v.setBigInt64(p, BigInt(o.pinnedAt), true), (p += 8);
  b.set(enc.encode(o.opener), p), (p += 32);
  b[p++] = o.finalized === false ? 0 : 1;
  b[p++] = o.closed === false ? 0 : 1;
  v.setUint16(p, o.samples ?? 0, true), (p += 2);
  b[p++] = 0;
  b[p++] = o.thin ? 1 : 0;
  v.setBigUint64(p, o.median ?? 0n, true);
  p += 8 + 8; // median, supply
  p += 2; // decimals, mint_authority_revoked
  if (o.cap !== undefined) {
    b[p] = 1;
    v.setBigUint64(p + 1, o.cap, true);
  }
  p += 1 + (o.cap !== undefined ? 8 : 0); // has_cap, cap if any
  v.setBigInt64(p, BigInt(o.finalizedAt ?? o.pinnedAt), true), (p += 8);
  if (o.pyth) {
    v.setBigInt64(p, o.pyth.price, true);
    v.setInt32(p + 8, o.pyth.exponent, true);
  }
  return b;
}

/** `SampleLog` bytes. */
export function encodeLog(samples: { slot: number; timestamp: number; price: bigint }[]): Uint8Array {
  const b = new Uint8Array(8 + 32 + 4 + samples.length * 24 + 1);
  const v = new DataView(b.buffer);
  v.setUint32(40, samples.length, true);
  samples.forEach((s, i) => {
    const o = 44 + i * 24;
    v.setBigUint64(o, BigInt(s.slot), true);
    v.setBigInt64(o + 8, BigInt(s.timestamp), true);
    v.setBigUint64(o + 16, s.price, true);
  });
  return b;
}

export const MINT = address("EL1V2wd6VSc6y8RsrZqQeCM3GHv4JU33fjgHjkvFpump");
export const MARKET = address("Sysvar1111111111111111111111111111111111111");

export function fakeChain(over: Partial<Chain> = {}): Chain {
  return {
    getAccountData: async () => new Uint8Array(100), // a live curve (byte 48 = 0)
    getLatestBlockhash: async () => ({ blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n }),
    getRecentFees: async () => [0, 100, 200, 300],
    getSlot: async () => 0,
    getClockUnix: async () => 2_000_000_000,
    getRent: async () => 1_000_000n,
    ...over,
  };
}

export const okEndpoint = (name: string, sent: string[] = []): Endpoint => ({ name, send: async w => (sent.push(w), `sig-${name}`) });
export const deadEndpoint = (name: string): Endpoint => ({ name, send: async () => Promise.reject(new Error("connection refused")) });
