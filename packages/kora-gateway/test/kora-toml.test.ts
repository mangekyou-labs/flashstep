import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { describe, expect, it } from "vitest";

const toml = parse(readFileSync(new URL("../config/kora.toml", import.meta.url), "utf8")) as any;
const v = toml.validation;

describe("config/kora.toml follows the Game Day README", () => {
  it("uses free pricing, two signatures and no durable nonces or paid tokens", () => {
    expect(v.price.type).toBe("free");
    expect(v.max_signatures).toBe(2);
    expect(v.allow_durable_transactions).toBe(false);
    expect(v.allowed_spl_paid_tokens).toEqual([]);
  });

  it("allows only Predict, Compute Budget, Associated Token, SPL Token and System, and the Demo USDC mint", () => {
    expect([...v.allowed_programs].sort()).toEqual([
      "11111111111111111111111111111111", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "ComputeBudget111111111111111111111111111111",
      "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    ]);
    expect(v.allowed_tokens).toEqual(["8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A"]);
  });

  it("lets the fee payer create accounts and nothing else", () => {
    const policy = v.fee_payer_policy;
    expect(policy.system).toMatchObject({ allow_create_account: true, allow_assign: false, allow_transfer: false, allow_allocate: false });
    for (const group of [policy.system.nonce, policy.spl_token, policy.token_2022]) {
      expect(Object.values(group).every(allowed => allowed === false)).toBe(true);
    }
  });

  it("bounds max_allowed_lamports to three token accounts plus the network fee", () => {
    const needed = 3 * 2_039_280 + 2 * 5_000;
    expect(v.max_allowed_lamports).toBeGreaterThanOrEqual(needed);
    expect(v.max_allowed_lamports).toBeLessThan(needed * 1.1);
  });

  it("exposes only discovery and sign-only signing", () => {
    const on = Object.entries(toml.kora.enabled_methods).filter(([, enabled]) => enabled).map(([name]) => name).sort();
    expect(on).toEqual(["get_payer_signer", "liveness", "sign_transaction"]);
  });
});
