"use client";

/**
 * Privy beside our own wallet code. The embedded wallet is signed with Privy's own `standardWallet`
 * (a Wallet Standard object), not through `@solana/kit-plugin-wallet`, so sign-in does not depend on
 * the kit plugin discovering it. Loaded only when NEXT_PUBLIC_PRIVY_APP_ID is set.
 */
import { PrivyProvider, useLoginWithEmail, useLoginWithOAuth, usePrivy } from "@privy-io/react-auth";
import { useExportWallet, useWallets } from "@privy-io/react-auth/solana";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { isInAppBrowser, privyConfig } from "~/auth/privy-config";

export type PrivyApi = {
  ready: boolean;
  googleAllowed: boolean;
  sendCode(email: string): Promise<void>;
  loginWithCode(code: string): Promise<void>;
  loginWithGoogle(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  logout(): Promise<void>;
  /** Opens Privy's export flow for the embedded wallet's private key. */
  exportKey(): Promise<void>;
  /** Signs a serialized v0 transaction with the embedded wallet. Null when there is none. */
  signTransaction: ((tx: Uint8Array, chain: string) => Promise<Uint8Array>) | null;
  address: string | null;
};

const Ctx = createContext<PrivyApi | null>(null);
export const usePrivyApi = () => useContext(Ctx);

function Inner({ children, googleAllowed }: { children: ReactNode; googleAllowed: boolean }) {
  const { ready, getAccessToken, logout } = usePrivy();
  const { sendCode, loginWithCode } = useLoginWithEmail();
  const { initOAuth } = useLoginWithOAuth();
  const { wallets } = useWallets();
  const { exportWallet } = useExportWallet();
  const embedded = wallets[0];

  const api = useMemo<PrivyApi>(() => {
    // The Wallet Standard object Privy exposes for each wallet.
    const std = (embedded as unknown as { standardWallet?: { features: Record<string, any>; accounts: readonly unknown[] } } | undefined)?.standardWallet;
    const signFeature = std?.features["solana:signTransaction"];
    return {
      ready,
      googleAllowed,
      sendCode: async email => void (await sendCode({ email })),
      loginWithCode: async code => void (await loginWithCode({ code })),
      loginWithGoogle: async () => void (await initOAuth({ provider: "google" })),
      getAccessToken,
      logout,
      exportKey: async () => void (await exportWallet()),
      address: embedded?.address ?? null,
      signTransaction: signFeature
        ? async (transaction, chain) => {
            const [out] = await signFeature.signTransaction({ account: std!.accounts[0], transaction, chain });
            return out.signedTransaction as Uint8Array;
          }
        : null,
    };
  }, [ready, googleAllowed, embedded, sendCode, loginWithCode, initOAuth, getAccessToken, logout, exportWallet]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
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
