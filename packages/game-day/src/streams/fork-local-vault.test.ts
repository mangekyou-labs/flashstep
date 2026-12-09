import { describe, expect, it } from "vitest";
import { vaultPosition } from "./fork-local-vault";

describe("local Vault positions", () => {
  it("values shares including escrow against NAV while excluding queued deposits", () => {
    expect(vaultPosition({
      shares: 20_000_000n, supply: 100_000_000n, idle: 95_000_000n,
      epochNav: 100_000_000n, outstanding: 10_000_000n, deposit: 25_000_000n, withdrawal: 5_000_000n,
    })).toEqual({
      shares: 25, lastEpochValue: 25, estimatedValue: 26.25, feesToday: null, atRisk: 2.5,
      queued: [{ kind: "deposit", amount: 25 }, { kind: "withdrawal", amount: 5 }],
    });
  });
});
