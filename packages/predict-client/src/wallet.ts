/** Devnet gating for Stream trades. Every Stream transaction names `solana:devnet` through Wallet Standard. */
export const DEVNET_CHAIN = "solana:devnet";

/** A Wallet Standard account or wallet lists the chains it can sign for. */
export function walletSupportsDevnet(w: { chains: readonly string[] }): boolean {
  return w.chains.includes(DEVNET_CHAIN);
}

/**
 * Stream trades go through one trusted RPC with staked-connection (SWQoS) service, never a public
 * endpoint, so nobody on the way can see and sandwich the transaction before the leader does.
 */
export function assertTrustedRpc(url: string, trusted: readonly string[]): string {
  if (trusted.length === 0) throw new Error("no trusted RPC is configured for Stream trades");
  if (!trusted.includes(url)) throw new Error("Stream trades only go through a trusted RPC");
  return url;
}
