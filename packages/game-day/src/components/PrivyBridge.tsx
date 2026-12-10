"use client";

/**
 * Privy beside our own wallet code. The embedded wallet is signed with Privy's own `standardWallet`
 * (a Wallet Standard object), not through `@solana/kit-plugin-wallet`, so sign-in does not depend on
 * the kit plugin discovering it. Loaded only when NEXT_PUBLIC_PRIVY_APP_ID is set.
 */
import { getIdentityToken, PrivyProvider, useLoginWithEmail, useLoginWithOAuth, usePrivy } from "@privy-io/react-auth";
import { useExportWallet, useWallets } from "@privy-io/react-auth/solana";
import { type ReactNode, useMemo } from "react";
import { isInAppBrowser, privyConfig } from "~/auth/privy-config";
import { type PrivyApi, PrivyCtx } from "./privy-context";

function Inner({ children, googleAllowed }: { children: ReactNode; googleAllowed: boolean }) {
  const { ready, authenticated, getAccessToken, logout } = usePrivy();
  const { sendCode, loginWithCode } = useLoginWithEmail();
  const { initOAuth } = useLoginWithOAuth();
  const { wallets } = useWallets();
  const { exportWallet } = useExportWallet();
  const embedded = wallets[0];

  const api = useMemo<PrivyApi>(() => {
    // The Wallet Standard object Privy exposes for each wallet.
    const std = (embedded as unknown as { standardWallet?: { features: Record<string, any>; accounts: readonly { address: string; chains: readonly string[] }[] } } | undefined)?.standardWallet;
    const signFeature = std?.features["solana:signTransaction"];
    const wallet = embedded?.standardWallet;
    // Privy marks the embedded wallet it returns from useWallets.
    const registryWallet = authenticated && wallet && "isPrivyWallet" in wallet && wallet.isPrivyWallet === true ? wallet : null;
    return {
      ready,
      googleAllowed,
      sendCode: async email => void (await sendCode({ email })),
      loginWithCode: async code => void (await loginWithCode({ code })),
      loginWithGoogle: async () => void (await initOAuth({ provider: "google" })),
      getAccessToken,
      getIdentityToken,
      logout,
      exportKey: async () => void (await exportWallet()),
      address: embedded?.address ?? null,
      registryWallet,
      signTransaction: signFeature
        ? async (transaction, chain) => {
            const account = std?.accounts.find(a => a.address === embedded?.address);
            if (!account || !account.chains.includes(chain)) throw new Error("The embedded wallet cannot sign on this network.");
            const [out] = await signFeature.signTransaction({ account, transaction, chain });
            return out.signedTransaction as Uint8Array;
          }
        : null,
    };
  }, [ready, authenticated, googleAllowed, embedded, sendCode, loginWithCode, initOAuth, getAccessToken, logout, exportWallet]);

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
