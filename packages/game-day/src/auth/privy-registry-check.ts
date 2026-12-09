import { getAddressDecoder } from "@solana/kit";
import type { Wallets } from "@wallet-standard/app";

type Wallet = ReturnType<Wallets["get"]>[number];

const devnet = "solana:devnet";
const signTransaction = "solana:signTransaction";

/** Reports registry membership and advertised capability without connecting or signing. */
export function checkPrivyRegistry(wallets: readonly Wallet[], wallet: Wallet | null, address: string | null): string {
  if (!wallet || !address) return "Check 1 skipped. Sign in with a Privy embedded wallet first.";
  if (!wallets.includes(wallet)) return `Check 1 failed. The Wallet Standard registry does not list the Privy wallet for ${address}.`;

  // Kit's wallet plugin filters for the configured chain and standard:connect, and drops accounts with a mismatched public key.
  const account = wallet.accounts.find(account =>
    account.address === address && account.publicKey.length === 32 && getAddressDecoder().decode(account.publicKey) === address,
  );
  if (!account || !wallet.chains.includes(devnet) || !("standard:connect" in wallet.features) || !account.chains.includes(devnet)) {
    return `Check 1 failed. The registered Privy wallet does not expose ${address} as a connectable devnet account.`;
  }

  const sign = wallet.features[signTransaction] as { signTransaction?: unknown; supportedTransactionVersions?: unknown } | undefined;
  if (!account.features.includes(signTransaction) || typeof sign?.signTransaction !== "function"
    || !Array.isArray(sign.supportedTransactionVersions) || !sign.supportedTransactionVersions.includes(0)) {
    return `Check 1 failed. The registered devnet account ${address} does not advertise v0 ${signTransaction}.`;
  }
  return `Check 1 PASS: ${address} is registered with devnet v0 ${signTransaction} capability.`;
}
