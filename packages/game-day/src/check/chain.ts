import { type Address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import type { Sample } from "./check";

/** `SampleLog`: disc 8, reading 32, Vec<Sample> (u32 length, then slot u64, timestamp i64, price u64). */
function decodeLog(d: Uint8Array): Sample[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const n = v.getUint32(40, true);
  if (d.length < 44 + n * 24) throw new Error("the Sample log is shorter than its length says");
  return Array.from({ length: n }, (_, i) => ({ timestamp: Number(v.getBigInt64(52 + i * 24, true)), price: v.getBigUint64(60 + i * 24, true) }));
}

/** Loads a Reading's Samples from its Sample log (mainnet, via `getAccountData`). The log is closed after finalizing, so this needs the Crank to keep it open or archive it. */
export function sampleLogLoader(readingsProgram: Address, getAccountData: (a: Address) => Promise<Uint8Array | null>) {
  return async (readingAddress: string): Promise<Sample[]> => {
    const [log] = await getProgramDerivedAddress({
      programAddress: readingsProgram,
      seeds: [new TextEncoder().encode("samples"), getAddressEncoder().encode(readingAddress as Address)],
    });
    const d = await getAccountData(log);
    if (!d) throw new Error("the Sample log is no longer onchain");
    return decodeLog(d);
  };
}
