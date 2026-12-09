"use client";

/** The Trader's account in the browser: session, wallet choice, balances and the signer for swaps. */
import { getWallets } from "@wallet-standard/app";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AccountClient, createAccountClient, type Me } from "~/auth/account-client";
import { type Balances, fetchBalances } from "~/auth/balances";
import { listSolanaWallets, signInWithWallet, type StdWallet } from "~/auth/wallet-signin";
import type { PrivyApi } from "./privy-context";

export const USDC_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export type AccountEnv = { accountUrl?: string; mainnetRpc?: string; devnetRpc?: string; demoMint?: string };

export function useAccount(env: AccountEnv, privy: PrivyApi | null) {
  const client: AccountClient | null = useMemo(() => (env.accountUrl ? createAccountClient(env.accountUrl) : null), [env.accountUrl]);
  const [me, setMe] = useState<Me | null>(null);
  const [signedVia, setVia] = useState<"email" | "wallet" | null>(null);
  const [wallets, setWallets] = useState<StdWallet[]>([]);
  const [balances, setBalances] = useState<Balances | null>(null);
  const connected = useRef<StdWallet | null>(null);
  const via = me?.via ?? signedVia;

  useEffect(() => {
    const reg = getWallets();
    const sync = () => setWallets(listSolanaWallets(reg.get() as unknown as StdWallet[]));
    sync();
    const off = [reg.on("register", sync), reg.on("unregister", sync)];
    return () => off.forEach(f => f());
  }, []);

  const refresh = useCallback(async () => setMe(client ? await client.me().catch(() => null) : null), [client]);
  useEffect(() => void refresh(), [refresh]);

  const refreshBalances = useCallback(async () => {
    if (!me || !env.mainnetRpc || !env.devnetRpc || !env.demoMint) return;
    setBalances(await fetchBalances({ wallet: me.wallet, mainnetRpc: env.mainnetRpc, devnetRpc: env.devnetRpc, usdcMint: USDC_MAINNET, demoMint: env.demoMint }));
  }, [me, env.mainnetRpc, env.devnetRpc, env.demoMint]);
  useEffect(() => void refreshBalances(), [refreshBalances]);

  /** Local Follows move into the account once, right after sign-in. */
  const afterSignIn = useCallback(
    async (localFollows: string[]) => {
      await client!.mergeFollows(localFollows);
      await refresh();
    },
    [client, refresh],
  );

  const signInPrivy = useCallback(
    async (localFollows: string[]) => {
      const token = await privy?.getAccessToken();
      if (!client || !token) throw new Error("Email sign-in did not finish. Try again.");
      await client.privy(token);
      setVia("email");
      await afterSignIn(localFollows);
    },
    [client, privy, afterSignIn],
  );

  const signInWallet = useCallback(
    async (w: StdWallet, localFollows: string[]) => {
      if (!client) throw new Error("Sign-in is not set up here yet.");
      await signInWithWallet({ wallet: w, api: client });
      connected.current = w;
      setVia("wallet");
      await afterSignIn(localFollows);
    },
    [client, afterSignIn],
  );

  const signOut = useCallback(async () => {
    await client?.signOut();
    await privy?.logout();
    connected.current = null;
    setMe(null);
    setVia(null);
    setBalances(null);
  }, [client, privy]);

  /** Signs a serialized transaction with whichever wallet the Trader signed in with. */
  const signTransaction = useCallback(
    async (tx: Uint8Array, chain: string): Promise<Uint8Array> => {
      if (!me) throw new Error("Sign in to sign this transaction.");
      if (via === "email") {
        if (privy?.address !== me.wallet || !privy.signTransaction) throw new Error("The embedded wallet does not match this session.");
        return privy.signTransaction(tx, chain);
      }
      // After a reload the wallet isn't "connected" by us; find the one that already authorizes this address.
      const w = connected.current ?? wallets.find(x => x.accounts.some(a => a.address === me?.wallet)) ?? null;
      const feature = w?.features["solana:signTransaction"];
      if (!w || !feature) throw new Error("Your wallet can't sign this. Sign in again.");
      const account = w.accounts.find(a => a.address === me.wallet);
      if (!account || !w.chains.includes(chain) || (account.chains && !account.chains.includes(chain))) {
        throw new Error("Your session wallet cannot sign on this network.");
      }
      const [out] = await feature.signTransaction({ account, transaction: tx, chain });
      return out.signedTransaction as Uint8Array;
    },
    [via, privy, me, wallets],
  );

  const wallet = connected.current ?? wallets.find(x => x.accounts.some(a => a.address === me?.wallet)) ?? null;
  const noDevnet = via === "wallet" && !!wallet && !wallet.chains.includes("solana:devnet");
  return { client, me, via, wallets, balances, refresh, refreshBalances, signInPrivy, signInWallet, signOut, signTransaction, noDevnet };
}
