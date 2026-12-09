/** Predict's `Market` account, the fields we read. Offsets from `state.rs`: 8-byte discriminator, then in declaration order. */
import { type Address, getAddressDecoder } from "@solana/kit";
import { phi } from "./above-cap.ts";

export type MarketAccount = {
  authority: Address;
  marketId: bigint;
  collateralMint: Address;
  yesMint: Address;
  noMint: Address;
  vault: Address;
  startTs: number;
  endTs: number;
  lZero: bigint;
  resolved: boolean;
  /** 0 unresolved, 1 Yes, 2 No. */
  winningSide: number;
  name: string;
};

const dec = getAddressDecoder();

export function decodeMarket(d: Uint8Array): MarketAccount {
  if (d.length < 379) throw new Error("not a Predict Market account");
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const key = (o: number) => dec.decode(d.subarray(o, o + 32));
  const nameBytes = d.subarray(315, 379);
  const nul = nameBytes.indexOf(0);
  return {
    authority: key(8),
    marketId: v.getBigUint64(40, true),
    collateralMint: key(48),
    yesMint: key(80),
    noMint: key(112),
    vault: key(144),
    startTs: Number(v.getBigInt64(176, true)),
    endTs: Number(v.getBigInt64(184, true)),
    lZero: v.getBigUint64(192, true) | (v.getBigUint64(200, true) << 64n),
    resolved: d[312] === 1,
    winningSide: d[313],
    name: new TextDecoder().decode(nul < 0 ? nameBytes : nameBytes.subarray(0, nul)),
  };
}

const discriminator = [219, 190, 213, 55, 0, 227, 198, 154];

export function isMarketAccount(bytes: Uint8Array): boolean {
  return bytes.length >= 379 && discriminator.every((byte, offset) => bytes[offset] === byte);
}

/** Marginal YES price from the current reserves and time-adjusted liquidity. */
export function marketChance(bytes: Uint8Array, market: MarketAccount, now: number): number | null {
  if (market.resolved || market.lZero === 0n || now >= market.endTs) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const reserve = (offset: number) => view.getBigUint64(offset, true) | (view.getBigUint64(offset + 8, true) << 64n);
  const remaining = market.endTs - now;
  return Math.round(100 * phi(Number(reserve(224) - reserve(208)) / (Number(market.lZero) * Math.sqrt(remaining))));
}
