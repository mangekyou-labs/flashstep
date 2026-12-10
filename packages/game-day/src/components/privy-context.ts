"use client";

import type { Wallets } from "@wallet-standard/app";
import { createContext, useContext } from "react";

export type PrivyApi = {
  ready: boolean;
  googleAllowed: boolean;
  walletSetup: "preparing" | "failed" | null;
  retryWalletSetup(): Promise<void>;
  sendCode(email: string): Promise<void>;
  loginWithCode(code: string): Promise<void>;
  loginWithGoogle(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  /** Privy's identity token: proves the signed-in user and their linked wallets to the Kora gateway. */
  getIdentityToken(): Promise<string | null>;
  logout(): Promise<void>;
  /** Opens Privy's export flow for the embedded wallet's private key. */
  exportKey(): Promise<void>;
  /** Signs a serialized v0 transaction with the embedded wallet. Null when there is none. */
  signTransaction: ((tx: Uint8Array, chain: string) => Promise<Uint8Array>) | null;
  address: string | null;
  /** The signed-in embedded wallet object from Privy for comparison against the registry. */
  registryWallet: ReturnType<Wallets["get"]>[number] | null;
};

export const PrivyCtx = createContext<PrivyApi | null>(null);
export const usePrivyApi = () => useContext(PrivyCtx);
