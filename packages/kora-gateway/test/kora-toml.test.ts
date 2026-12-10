import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import { describe, expect, it } from "vitest";
import { MEMO_PROGRAM } from "../src/vet.ts";
import { DEMO_MINT } from "./helpers.ts";

/** Renders the template the way the container entrypoint does, and parses the result. */
function render(env: Record<string, string>) {
  const out = join(mkdtempSync(join(tmpdir(), "kora-toml-")), "kora.toml");
  execFileSync("sh", [new URL("../render-kora-config.sh", import.meta.url).pathname, new URL("../config/kora.toml.template", import.meta.url).pathname, out], {
    env: { PATH: process.env.PATH ?? "", ...env }, stdio: "pipe",
  });
  return parse(readFileSync(out, "utf8")) as any;
}

const toml = render({ DEMO_MINT });
const v = toml.validation;

describe("the rendered kora.toml follows the Game Day README", () => {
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
    expect(v.allowed_tokens).toEqual([DEMO_MINT]);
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

  it("keeps the Memo program out of the allowlist unless ALLOW_PRIVY_MEMO is 1 or true", () => {
    for (const flag of [undefined, "0", "", "yes"]) {
      expect(render({ DEMO_MINT, ...(flag === undefined ? {} : { ALLOW_PRIVY_MEMO: flag }) }).validation.allowed_programs).not.toContain(MEMO_PROGRAM);
    }
    for (const flag of ["1", "true"]) {
      const programs = render({ DEMO_MINT, ALLOW_PRIVY_MEMO: flag }).validation.allowed_programs;
      expect(programs).toContain(MEMO_PROGRAM);
      expect(programs).toHaveLength(v.allowed_programs.length + 1);
    }
  });

  it("takes allowed_tokens from DEMO_MINT, and refuses a missing or malformed one", () => {
    const other = "3WQ8hCiKnUUzcAUNGqFBFNs3rPNvCNy9cSJdSPd6vTes";
    expect(render({ DEMO_MINT: other }).validation.allowed_tokens).toEqual([other]);
    for (const bad of [undefined, "", 'x"] #', "not a mint"]) {
      expect(() => render(bad === undefined ? {} : { DEMO_MINT: bad })).toThrow();
    }
  });
});
