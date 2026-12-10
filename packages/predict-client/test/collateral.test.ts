import { describe, expect, it } from "vitest";
import { collateralMintFromEnv, DEVNET_MUSDC, FAUCET_DEMO_MINT } from "../src/index.ts";

describe("the configured Demo USDC mint", () => {
  it("accepts the faucet mint and the older Predict mint", () => {
    expect(collateralMintFromEnv("8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A")).toBe(FAUCET_DEMO_MINT);
    expect(collateralMintFromEnv(" 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ\n")).toBe(DEVNET_MUSDC);
  });

  it.each([undefined, "", "  ", "not-an-address", "8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQi"])(
    "fails closed on %j", raw => {
      expect(() => collateralMintFromEnv(raw)).toThrow(/collateral mint/i);
    });
});
