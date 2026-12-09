import { describe, expect, it } from "vitest";
import { decodeMarketResult, marketResultAddress, readMarketResults } from "./market-result";

const HASH = "ae4520585f8b6f1d1b29f380fd669ba3";

/** 95 bytes: discriminator, market_id string (u32 len + 32 chars), outcome, settlement_time, claims_enabled, created_at, bump, padding. */
function account(outcome: number, hash = HASH, disc = "e474c0ea7d36458e"): Uint8Array {
  const b = new Uint8Array(95);
  b.set(Buffer.from(disc, "hex"), 0);
  new DataView(b.buffer).setUint32(8, 32, true);
  b.set(new TextEncoder().encode(hash), 12);
  b[44] = outcome;
  return b;
}

describe("Jupiter MarketResult", () => {
  it("derives the account from the position's marketIdHash", async () => {
    // Probed on mainnet (research 19): this hash resolves to this closed market's result account.
    expect(await marketResultAddress(HASH)).toBe("7qB5WK22zRYwgNh571LRoDHWfcFs7NtVcW8wdbs9PEYV");
  });

  it("decodes yes, no, split and refund", () => {
    expect(decodeMarketResult(account(1))).toEqual({ marketIdHash: HASH, outcome: "yes" });
    expect(decodeMarketResult(account(0))?.outcome).toBe("no");
    expect(decodeMarketResult(account(2))?.outcome).toBe("split");
    expect(decodeMarketResult(account(3))?.outcome).toBe("refund");
  });

  it("refuses anything that isn't a MarketResult", () => {
    expect(decodeMarketResult(account(1, HASH, "0000000000000000"))).toBeNull();
    expect(decodeMarketResult(new Uint8Array(10))).toBeNull();
    expect(decodeMarketResult(account(9))).toBeNull();
  });

  it("reads a batch from the chain and reports only the markets that have a result", async () => {
    const other = "0123456789abcdef0123456789abcdef";
    const rpc = async (_method: string, params: unknown[]) => {
      expect((params[0] as string[]).length).toBe(2);
      return { value: [{ owner: "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp", data: [Buffer.from(account(2)).toString("base64"), "base64"] }, null] };
    };
    expect(await readMarketResults([HASH, other], rpc)).toEqual({ [HASH]: "split" });
  });

  it("ignores an account the Jupiter program does not own", async () => {
    const rpc = async () => ({ value: [{ owner: "11111111111111111111111111111111", data: [Buffer.from(account(1)).toString("base64"), "base64"] }] });
    expect(await readMarketResults([HASH], rpc)).toEqual({});
  });
});
