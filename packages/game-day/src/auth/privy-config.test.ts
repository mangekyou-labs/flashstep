import { describe, expect, it } from "vitest";
import { findLinkedEmbeddedSolanaWallet, isInAppBrowser, needsEmbeddedSolanaWallet, privyConfig, SPEND_CAP_USD, withinSpendCap } from "./privy-config";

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

describe("needsEmbeddedSolanaWallet", () => {
  // Privy skips createOnLogin for whitelabel logins (loginWithCode, OAuth), so the bridge creates the wallet itself.
  const email = { type: "email", address: "t@example.com" };
  const solana = { type: "wallet", chainType: "solana", walletClientType: "privy", address: "So1" };
  it("asks for a wallet once a signed-in user has no embedded Solana wallet", () => {
    expect(needsEmbeddedSolanaWallet({ ready: true, walletsReady: true, authenticated: true, linkedAccounts: [email] })).toBe(true);
  });
  it("leaves users who already have one, or an Ethereum-only or external wallet, as they are", () => {
    expect(needsEmbeddedSolanaWallet({ ready: true, walletsReady: true, authenticated: true, linkedAccounts: [email, solana] })).toBe(false);
    expect(needsEmbeddedSolanaWallet({ ready: true, walletsReady: true, authenticated: true, linkedAccounts: [email, { ...solana, walletClientType: "phantom" }] })).toBe(true);
    expect(needsEmbeddedSolanaWallet({ ready: true, walletsReady: true, authenticated: true, linkedAccounts: [email, { ...solana, chainType: "ethereum" }] })).toBe(true);
  });
  it("waits for the wallet connection after the user signs in", () => {
    expect(needsEmbeddedSolanaWallet({ ready: true, walletsReady: false, authenticated: true, linkedAccounts: [email] })).toBe(false);
    expect(needsEmbeddedSolanaWallet({ ready: false, walletsReady: true, authenticated: true, linkedAccounts: [email] })).toBe(false);
    expect(needsEmbeddedSolanaWallet({ ready: true, walletsReady: true, authenticated: false, linkedAccounts: [] })).toBe(false);
    expect(needsEmbeddedSolanaWallet({ ready: true, walletsReady: true, authenticated: true, linkedAccounts: undefined })).toBe(false);
  });
});

describe("findLinkedEmbeddedSolanaWallet", () => {
  it("uses the Trader’s linked Privy Solana wallet even when other wallets were linked first", () => {
    const embedded = { type: "wallet", chainType: "solana", walletClientType: "privy", address: "Trader" };
    expect(findLinkedEmbeddedSolanaWallet([
      { ...embedded, walletClientType: "phantom", address: "External" },
      { ...embedded, chainType: "ethereum", address: "Ethereum" },
      embedded,
    ])?.address).toBe("Trader");
  });
});
