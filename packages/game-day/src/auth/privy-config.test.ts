import { describe, expect, it } from "vitest";
import { isInAppBrowser, privyConfig, SPEND_CAP_USD, withinSpendCap } from "./privy-config";

describe("isInAppBrowser", () => {
  it("spots the in-app browsers where Google blocks OAuth", () => {
    expect(isInAppBrowser("Mozilla/5.0 (iPhone) AppleWebKit Mobile/15E148 Instagram 300.0")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit Chrome/120 Mobile Safari/537.36 FBAV/400")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14; Pixel; wv) AppleWebKit Version/4.0 Chrome/120 Mobile Safari/537.36")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit Chrome/120 Safari/537.36")).toBe(false);
    expect(isInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Version/17.0 Mobile Safari/604.1")).toBe(false);
  });
});

describe("privyConfig", () => {
  it("offers email codes first and Google only in a real browser", () => {
    expect(privyConfig({ inAppBrowser: false }).loginMethods).toEqual(["email", "google"]);
    expect(privyConfig({ inAppBrowser: true }).loginMethods).toEqual(["email"]);
  });
  it("creates the Solana wallet on login and hides Privy's own confirm modal so the ticket is the only confirm", () => {
    const c = privyConfig({ inAppBrowser: false });
    expect(c.embeddedWallets.solana.createOnLogin).toBe("users-without-wallets");
    expect(c.embeddedWallets.showWalletUIs).toBe(false);
    expect(c.appearance.walletChainType).toBe("solana-only");
  });
});

describe("spend cap", () => {
  it("is $500 per trade", () => {
    expect(SPEND_CAP_USD).toBe(500);
    expect(withinSpendCap(500)).toBe(true);
    expect(withinSpendCap(500.01)).toBe(false);
  });
});
