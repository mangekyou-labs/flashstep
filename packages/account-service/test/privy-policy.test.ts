import { describe, expect, it } from "vitest";
import { PREDICT_PROGRAM, buildSpendPolicy } from "../src/privy-policy.ts";

describe("Privy spend policy", () => {
  const p = buildSpendPolicy({ capUsd: 500 });
  const swapRule = () => p.rules.find(r => r.name.startsWith("Predict swap"))!;

  it("is a Solana policy that caps a Predict swap at $500 of 6-decimal USDC", () => {
    expect(p.chain_type).toBe("solana");
    const cond = swapRule().conditions.find(c => c.field_source === "solana_instruction_data");
    expect(cond).toMatchObject({ field: "swap.args.amount_in", operator: "lte", value: "500000000" });
    expect(swapRule().conditions.find(c => c.field === "programId")?.value).toBe(PREDICT_PROGRAM);
  });
  it("covers both signing methods and carries the swap discriminator from the IDL", () => {
    expect([...new Set(p.rules.map(r => r.method))].sort()).toEqual(["signAndSendTransaction", "signTransaction"]);
    const idl = (swapRule().conditions.find(c => c.field_source === "solana_instruction_data") as { idl: { instructions: { discriminator: number[] }[] } }).idl;
    expect(idl.instructions[0].discriminator).toEqual([248, 198, 158, 145, 225, 117, 135, 200]);
  });
  it("keeps rule names within Privy's 50 character limit", () => {
    for (const r of p.rules) expect(r.name.length).toBeLessThanOrEqual(50);
  });
});
