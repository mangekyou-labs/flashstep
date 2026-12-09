import { describe, expect, it } from "vitest";
import { FAUCET_FAILED, getDemoUsdc } from "./faucet";

describe("getDemoUsdc", () => {
  it("says how much arrived", async () => {
    expect(await getDemoUsdc(async () => ({ signature: "s", amount: 1000 }))).toEqual({ ok: true, message: "Added $1,000 demo USDC" });
  });
  it("shows one line on any failure, whatever the cause", async () => {
    for (const err of [new Error("faucet answered 500"), new Error("rate limited"), new TypeError("fetch failed")]) {
      const r = await getDemoUsdc(async () => {
        throw err;
      });
      expect(r).toEqual({ ok: false, message: "Demo funds unavailable, try again shortly" });
    }
    expect(FAUCET_FAILED).toBe("Demo funds unavailable, try again shortly");
  });
});
