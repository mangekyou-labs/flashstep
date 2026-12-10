/** Privy settings for email wallets. Pure, so the choices are tested without loading the SDK. */
export const SPEND_CAP_USD = 500;
export const withinSpendCap = (usd: number) => usd <= SPEND_CAP_USD;

/** Google refuses OAuth inside embedded webviews (X, Instagram, Facebook, Telegram, Android `wv`). Email codes work everywhere. */
export function isInAppBrowser(ua: string): boolean {
  return /FBAN|FBAV|Instagram|Line\/|Twitter|TelegramBot|Telegram|; wv\)|\bwv\b/i.test(ua);
}

export function privyConfig(o: { inAppBrowser: boolean }) {
  return {
    loginMethods: o.inAppBrowser ? (["email"] as const) : (["email", "google"] as const),
    appearance: { walletChainType: "solana-only" as const },
    embeddedWallets: {
      // The ticket is the only confirm: Privy's own modal stays hidden for email wallets.
      showWalletUIs: false,
      solana: { createOnLogin: "users-without-wallets" as const },
    },
  };
}

type LinkedAccount = { type: string; chainType?: string; walletClientType?: string; address?: string };

export function findLinkedEmbeddedSolanaWallet(accounts: readonly LinkedAccount[] | undefined) {
  return accounts?.find(account => account.type === "wallet" && account.chainType === "solana" && account.walletClientType === "privy");
}

/**
 * Privy's `createOnLogin` covers only its own modal, not whitelabel logins such as `loginWithCode` and
 * OAuth, which is how Traders sign in. So the bridge creates the Solana wallet itself when this says so:
 * signed in, the wallet connection is ready, and no Privy-embedded Solana wallet is linked.
 */
export function needsEmbeddedSolanaWallet(o: { ready: boolean; walletsReady: boolean; authenticated: boolean; linkedAccounts: readonly LinkedAccount[] | undefined }): boolean {
  if (!o.ready || !o.walletsReady || !o.authenticated || !o.linkedAccounts) return false;
  return !findLinkedEmbeddedSolanaWallet(o.linkedAccounts);
}
