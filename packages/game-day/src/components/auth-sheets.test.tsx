/** Smoke test: the sign-in, first-trade and deposit sheets render what the first-trade path promises. */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StdWallet } from "~/auth/wallet-signin";
import { DepositSheet, FirstTradeSheetView, SignInSheet } from "./AuthSheets";
import type { PrivyApi } from "./privy-context";

const wallet = { name: "Phantom", icon: "data:,", chains: ["solana:mainnet"], accounts: [], features: {} } as StdWallet;
const privy = { ready: true, googleAllowed: true } as PrivyApi;
const noop = async () => {};

describe("SignInSheet", () => {
  it("offers Continue with email and Use a wallet, with Google where the browser allows it", () => {
    const out = renderToString(<SignInSheet onClose={() => {}} privy={privy} wallets={[wallet]} onPrivyLoggedIn={noop} onWallet={noop} />);
    expect(out).toContain("Continue with email");
    expect(out).toContain("Continue with Google");
    expect(out).toContain("Use a wallet");
    expect(out).toContain("Phantom");
  });
  it("hides Google in an in-app browser", () => {
    const out = renderToString(<SignInSheet onClose={() => {}} privy={{ ...privy, googleAllowed: false }} wallets={[]} onPrivyLoggedIn={noop} onWallet={noop} />);
    expect(out).not.toContain("Google");
  });
  it("offers to retry wallet setup for a signed-in Trader after creation fails", () => {
    const out = renderToString(
      <SignInSheet onClose={() => {}} privy={{ ...privy, walletSetup: "failed", retryWalletSetup: noop }} wallets={[]} onPrivyLoggedIn={noop} onWallet={noop} />,
    );
    expect(out).toContain("Could not set up your Solana wallet.");
    expect(out).toContain("Retry wallet setup");
    expect(out).not.toContain("Email me a code");
  });
  it("continues with an already connected Privy wallet", () => {
    const out = renderToString(<SignInSheet onClose={() => {}} privy={{ ...privy, address: "embedded-wallet" }} wallets={[]} onPrivyLoggedIn={noop} onWallet={noop} />);
    expect(out).toContain("Continue with Solana wallet");
    expect(out).not.toContain("Email me a code");
  });
});

describe("the first-trade sheets", () => {
  it("shows one 'Before your first trade' sheet with a single confirm", () => {
    const out = renderToString(<FirstTradeSheetView kind="game" onClose={() => {}} onConfirm={noop} />);
    expect(out).toContain("Before your first trade");
    expect(out).toContain("Real USDC. You can lose all of it.");
  });
  it("shows the address, Get USDC and the SOL top-up, and no card on-ramp", () => {
    const out = renderToString(<DepositSheet address="Addr111" balances={{ lamports: 1e9, sol: 1, usdc: 0, demo: 0 }} solUsd={150} onClose={() => {}} onGetUsdc={noop} onTopUp={noop} />);
    expect(out).toContain("Addr111");
    expect(out).toContain("Get USDC");
    expect(out).toContain("Top up SOL");
    expect(out).not.toMatch(/card|Apple Pay|MoonPay/i);
  });
});
