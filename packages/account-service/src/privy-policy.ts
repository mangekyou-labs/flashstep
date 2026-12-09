/** Per-trade spend policy for Privy embedded wallets. Applied once by `scripts/apply-privy-policy.ts` (a User step). */
export const PREDICT_PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const OTHER_PROGRAMS = [
  "ComputeBudget111111111111111111111111111111",
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", // Jupiter swap, for Get USDC and the top-up
];

// Only `swap` is described, with the discriminator from the deployed Predict IDL (predict-client/idl/pm_amm.json).
const SWAP_IDL = {
  instructions: [
    {
      name: "swap",
      discriminator: [248, 198, 158, 145, 225, 117, 135, 200],
      accounts: [{ name: "signer" }],
      args: [
        { name: "direction", type: { defined: { name: "SwapDirection" } } },
        { name: "amount_in", type: "u64" },
        { name: "min_output", type: "u64" },
      ],
    },
  ],
  types: [
    {
      name: "SwapDirection",
      type: { kind: "enum", variants: [{ name: "BuyYesWithUsdc" }, { name: "BuyNoWithUsdc" }, { name: "SellYesForUsdc" }, { name: "SellNoForUsdc" }, { name: "YesToNo" }, { name: "NoToYes" }] },
    },
  ],
};

type Condition = { field_source: string; field: string; operator: string; value: string | string[]; idl?: unknown };
type Rule = { name: string; method: "signTransaction" | "signAndSendTransaction"; conditions: Condition[]; action: "ALLOW" };

export function buildSpendPolicy(o: { capUsd: number }) {
  const cap = String(BigInt(Math.round(o.capUsd * 1e6)));
  const rules: Rule[] = [];
  for (const method of ["signTransaction", "signAndSendTransaction"] as const) {
    rules.push({
      name: `Predict swap up to $${o.capUsd}`,
      method,
      conditions: [
        { field_source: "solana_program_instruction", field: "programId", operator: "eq", value: PREDICT_PROGRAM },
        { field_source: "solana_instruction_data", idl: SWAP_IDL, field: "swap.args.amount_in", operator: "lte", value: cap },
      ],
      action: "ALLOW",
    });
    rules.push({
      name: "Allow fee, token and Jupiter programs",
      method,
      conditions: [{ field_source: "solana_program_instruction", field: "programId", operator: "in", value: OTHER_PROGRAMS }],
      action: "ALLOW",
    });
  }
  return { version: "1.0", name: `Per-trade cap $${o.capUsd}`, chain_type: "solana" as const, rules };
}
