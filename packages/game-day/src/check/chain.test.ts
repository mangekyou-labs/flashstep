import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { sampleLogLoader } from "./chain";

const PROGRAM = address("6hiKd72ZsSbxwphLxefNi1Vvg311P4Re7g7GUo1Cd7fN");
const READING = address("9xQeWvG816bUx9EP3VfnW2tPnvmC1R8yGo4GKBZqLm3A");

function logBytes(samples: { slot: number; timestamp: number; price: bigint }[]) {
  const b = new Uint8Array(8 + 32 + 4 + samples.length * 24 + 1);
  b.set([107, 4, 3, 245, 151, 241, 219, 192]);
  b.set(getAddressEncoder().encode(READING), 8);
  const v = new DataView(b.buffer);
  v.setUint32(40, samples.length, true);
  samples.forEach((s, i) => {
    v.setBigUint64(44 + i * 24, BigInt(s.slot), true);
    v.setBigInt64(52 + i * 24, BigInt(s.timestamp), true);
    v.setBigUint64(60 + i * 24, s.price, true);
  });
  return b;
}

describe("rereading Samples from the Readings program", () => {
  it("reads the Sample log at the program's address for that Reading", async () => {
    const [log] = await getProgramDerivedAddress({ programAddress: PROGRAM, seeds: [new TextEncoder().encode("samples"), getAddressEncoder().encode(READING)] });
    const load = sampleLogLoader(PROGRAM, async a => (a === log ? { owner: PROGRAM, data: logBytes([{ slot: 5, timestamp: 970, price: 100n }, { slot: 6, timestamp: 971, price: 101n }]) } : null));
    expect(await load(READING)).toEqual([{ timestamp: 970, price: 100n }, { timestamp: 971, price: 101n }]);
  });
  it("rejects an account from another program or for another Reading", async () => {
    const bytes = logBytes([]);
    await expect(sampleLogLoader(PROGRAM, async () => ({ owner: READING, data: bytes }))(READING)).rejects.toThrow(/does not match/);
    bytes[8] ^= 1;
    await expect(sampleLogLoader(PROGRAM, async () => ({ owner: PROGRAM, data: bytes }))(READING)).rejects.toThrow(/does not match/);
  });
  it("says so when the log has been closed", async () => {
    await expect(sampleLogLoader(PROGRAM, async () => null)(READING)).rejects.toThrow(/no longer onchain/);
  });
});
