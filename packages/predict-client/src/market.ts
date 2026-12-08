/** Predict's `Market` account, the fields we read. Offsets from `state.rs`: 8-byte discriminator, then in declaration order. */
import { type Address, getAddressDecoder } from "@solana/kit";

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
