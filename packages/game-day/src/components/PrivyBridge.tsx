"use client";

/**
 * Privy beside our own wallet code. The embedded wallet is signed with Privy's own `standardWallet`
 * (a Wallet Standard object), not through `@solana/kit-plugin-wallet`, so sign-in does not depend on
 * the kit plugin discovering it. Loaded only when NEXT_PUBLIC_PRIVY_APP_ID is set.
 */
import { getIdentityToken, PrivyProvider, useIdentityToken, useLoginWithEmail, useLoginWithOAuth, usePrivy } from "@privy-io/react-auth";
import { useCreateWallet, useExportWallet, useWallets } from "@privy-io/react-auth/solana";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createIdentityTokens } from "~/auth/identity-token";
import { findLinkedEmbeddedSolanaWallet, isInAppBrowser, needsEmbeddedSolanaWallet, privyConfig } from "~/auth/privy-config";
import { createWalletSetup } from "~/auth/privy-wallet-setup";
import { type PrivyApi, PrivyCtx } from "./privy-context";

function Inner({ children, googleAllowed }: { children: ReactNode; googleAllowed: boolean }) {
  const { ready, authenticated, user, getAccessToken, logout } = usePrivy();
  const { sendCode, loginWithCode } = useLoginWithEmail();
  const { initOAuth } = useLoginWithOAuth();
  const { wallets, ready: walletsReady } = useWallets();
  const { exportWallet } = useExportWallet();
  const { createWallet } = useCreateWallet();
  const userId = authenticated ? user?.id ?? null : null;
  const linkedAddress = userId ? findLinkedEmbeddedSolanaWallet(user?.linkedAccounts)?.address : undefined;
  const embedded = walletsReady && linkedAddress
    ? wallets.find(({ address, standardWallet }) => address === linkedAddress && "isPrivyWallet" in standardWallet && standardWallet.isPrivyWallet === true)
    : undefined;

  // Whitelabel sign-in skips createOnLogin. Wait for the wallet connection before asking Privy to create a wallet.
  const [failedUserId, reportFailure] = useState<string | null>(null);
  const [setupWallet] = useState(() => createWalletSetup(reportFailure));
  const needsWallet = needsEmbeddedSolanaWallet({ ready, walletsReady, authenticated, linkedAccounts: user?.linkedAccounts });
  const create = needsWallet ? createWallet : null;
  useEffect(() => {
    void setupWallet({ userId, createWallet: create });
  }, [setupWallet, userId, create]);
  const retryWalletSetup = useCallback(() => setupWallet({ userId, createWallet: create, retry: true }), [setupWallet, userId, create]);
  const walletSetup = userId && !embedded ? (needsWallet && failedUserId === userId ? "failed" : "preparing") : null;

  // Read through a ref: a refreshed token must not rebuild the API, which would drop a trade in progress.
  const { identityToken } = useIdentityToken();
  const heldToken = useRef(identityToken);
  useEffect(() => { heldToken.current = identityToken; }, [identityToken]);
  const [identityTokens] = useState(() => createIdentityTokens(getIdentityToken));

  const api = useMemo<PrivyApi>(() => {
    // The Wallet Standard object Privy exposes for each wallet.
    const std = (embedded as unknown as { standardWallet?: { features: Record<string, any>; accounts: readonly { address: string; chains: readonly string[] }[] } } | undefined)?.standardWallet;
    const signFeature = std?.features["solana:signTransaction"];
    return {
      ready,
      googleAllowed,
      walletSetup,
      retryWalletSetup,
      sendCode: async email => void (await sendCode({ email })),
      loginWithCode: async code => void (await loginWithCode({ code })),
      loginWithGoogle: async () => void (await initOAuth({ provider: "google" })),
      getAccessToken,
      getIdentityToken: async () => (userId && linkedAddress ? identityTokens({ userId, address: linkedAddress }, heldToken.current) : null),
      logout,
      exportKey: async () => void (await exportWallet()),
      address: embedded?.address ?? null,
      registryWallet: embedded?.standardWallet ?? null,
      signTransaction: signFeature
        ? async (transaction, chain) => {
            const account = std?.accounts.find(a => a.address === embedded?.address);
            if (!account || !account.chains.includes(chain)) throw new Error("The embedded wallet cannot sign on this network.");
            const [out] = await signFeature.signTransaction({ account, transaction, chain });
            return out.signedTransaction as Uint8Array;
          }
        : null,
    };
  }, [ready, googleAllowed, walletSetup, retryWalletSetup, embedded, userId, linkedAddress, identityTokens, sendCode, loginWithCode, initOAuth, getAccessToken, logout, exportWallet]);

  return <PrivyCtx.Provider value={api}>{children}</PrivyCtx.Provider>;
}

export default function PrivyRoot({ appId, children }: { appId: string; children: ReactNode }) {
  const inApp = typeof navigator !== "undefined" && isInAppBrowser(navigator.userAgent);
  const config = privyConfig({ inAppBrowser: inApp });
  return (
    <PrivyProvider appId={appId} config={{ ...config, loginMethods: [...config.loginMethods] }}>
      <Inner googleAllowed={!inApp}>{children}</Inner>
    </PrivyProvider>
  );
}
