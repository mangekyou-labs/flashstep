import { address as solanaAddress, getAddressEncoder } from "@solana/kit";
import { getWallets, type Wallets } from "@wallet-standard/app";
import { describe, expect, it } from "vitest";
import { checkPrivyRegistry } from "./privy-registry-check";

type Wallet = ReturnType<Wallets["get"]>[number];

const address = solanaAddress("EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k");
const devnet = "solana:devnet";
const signTransaction = "solana:signTransaction";

function embeddedWallet(): Wallet {
  const account: Wallet["accounts"][number] = {
    address,
    publicKey: Uint8Array.from(getAddressEncoder().encode(address)),
    chains: [devnet],
    features: [signTransaction],
  };
  return {
    name: "Embedded wallet",
    version: "1.0.0",
    icon: "data:image/svg+xml;base64,",
    chains: [devnet],
    features: {
      "standard:connect": { connect: async () => ({ accounts: [account] }) },
      [signTransaction]: { supportedTransactionVersions: ["legacy", 0], signTransaction: async () => [] },
    },
    accounts: [account],
  };
}

describe("the Privy registry rehearsal check", () => {
  it("passes the signed-in Privy account even when the registered wallet has no Privy name", () => {
    const wallet = embeddedWallet();
    const registry = getWallets();
    const unregister = registry.register(wallet);
    try {
      expect(checkPrivyRegistry(registry.get(), wallet, address)).toContain(`PASS: ${address}`);
    } finally {
      unregister();
    }
  });

  it("rejects an unrelated Privy-named wallet that advertises the same address", () => {
    const wallet = embeddedWallet();
    const lookalike = { ...wallet, name: "Privy" };
    expect(checkPrivyRegistry([lookalike], wallet, address)).toContain(`does not list the Privy wallet for ${address}`);
  });

  it("skips the check before the Privy account signs in", () => {
    expect(checkPrivyRegistry([embeddedWallet()], null, null)).toContain("Sign in with a Privy embedded wallet first");
  });

  const capabilityCases: { name: string; wallet?: Partial<Wallet>; account?: Partial<Wallet["accounts"][number]>; detail: string }[] = [
    { name: "different address", account: { address: "11111111111111111111111111111111" }, detail: "as a connectable devnet account" },
    { name: "mismatched public key", account: { publicKey: new Uint8Array(32) }, detail: "as a connectable devnet account" },
    { name: "mainnet-only account", account: { chains: ["solana:mainnet"] }, detail: "as a connectable devnet account" },
    { name: "mainnet-only wallet", wallet: { chains: ["solana:mainnet"] }, detail: "as a connectable devnet account" },
    { name: "missing connect feature", wallet: { features: {} }, detail: "as a connectable devnet account" },
    { name: "missing account signing feature", account: { features: [] }, detail: "does not advertise v0" },
    {
      name: "legacy-only signing feature",
      wallet: { features: {
        "standard:connect": { connect: async () => ({ accounts: [] }) },
        [signTransaction]: { supportedTransactionVersions: ["legacy"], signTransaction: async () => [] },
      } },
      detail: "does not advertise v0",
    },
  ];

  it.each(capabilityCases)("rejects a registered wallet with $name", ({ wallet: walletOverride, account, detail }) => {
    const base = embeddedWallet();
    const wallet = { ...base, ...walletOverride, accounts: [{ ...base.accounts[0], ...account }] };
    expect(checkPrivyRegistry([wallet], wallet, address)).toContain(detail);
  });
});
