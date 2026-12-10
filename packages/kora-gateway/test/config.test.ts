import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { STREAM_TRADE_COMPUTE_UNITS } from "@flashstep/predict-client";
import { DEMO_MINT } from "./helpers.ts";

const required = {
  ALLOWED_ORIGINS: "https://game.example, https://staging.example",
  DEMO_MINT,
  JOBS_FILE: "/data/jobs.json",
  MARKET_AUTHORITIES: "11111111111111111111111111111111",
  KORA_PAYER: "11111111111111111111111111111112",
  PRIVY_APP_ID: "app-id",
  PRIVY_VERIFICATION_KEY: "-----BEGIN PUBLIC KEY-----\\nabc\\n-----END PUBLIC KEY-----",
};

describe("gateway configuration", () => {
  it("defaults to port 8090, a local Kora, no memo, and the documented limits", () => {
    const c = loadConfig(required);
    expect(c).toMatchObject({
      port: 8090, koraUrl: "http://127.0.0.1:8080", allowMemo: false, maxComputeUnits: STREAM_TRADE_COMPUTE_UNITS,
      allowedOrigins: ["https://game.example", "https://staging.example"], collateralMint: required.DEMO_MINT,
    });
    expect(c.koraApiKey).toBeUndefined();
  });

  it("limits sponsored token accounts per wallet by default, and reads the Privy settings", () => {
    const c = loadConfig(required);
    expect(c.budget).toMatchObject({ perWalletAtas: 10 });
    expect(c).toMatchObject({ privyAppId: "app-id", privyVerificationKey: required.PRIVY_VERIFICATION_KEY });
    expect(loadConfig({ ...required, WALLET_ATAS: "4" }).budget.perWalletAtas).toBe(4);
  });

  it("reads PORT for hosts such as Render", () => {
    expect(loadConfig({ ...required, PORT: "10000" }).port).toBe(10000);
  });

  it("turns the Privy check memo on only for an explicit 1 or true", () => {
    expect(loadConfig({ ...required, ALLOW_PRIVY_MEMO: "1" }).allowMemo).toBe(true);
    expect(loadConfig({ ...required, ALLOW_PRIVY_MEMO: "yes" }).allowMemo).toBe(false);
  });

  it.each(["ALLOWED_ORIGINS", "DEMO_MINT", "JOBS_FILE", "MARKET_AUTHORITIES", "KORA_PAYER", "PRIVY_APP_ID", "PRIVY_VERIFICATION_KEY"])("refuses to start without %s", name => {
    const { [name as keyof typeof required]: _, ...rest } = required;
    expect(() => loadConfig(rest)).toThrow(name);
  });

  it("refuses a wildcard origin and a malformed mint or payer", () => {
    expect(() => loadConfig({ ...required, ALLOWED_ORIGINS: "*" })).toThrow("ALLOWED_ORIGINS");
    expect(() => loadConfig({ ...required, DEMO_MINT: "nope" })).toThrow("DEMO_MINT");
    expect(() => loadConfig({ ...required, KORA_PAYER: "nope" })).toThrow("KORA_PAYER");
  });
});
