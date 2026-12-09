"use client";

import { createContext, useContext } from "react";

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

export const PrivyCtx = createContext<PrivyApi | null>(null);
export const usePrivyApi = () => useContext(PrivyCtx);

