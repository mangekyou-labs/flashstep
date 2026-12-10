"use client";

/**
 * Build checks for ticket 10, run by a person with a Privy app and a Kora node (neither exists in CI):
 *  1. Does Wallet Standard list the signed-in Privy account with devnet v0 signing capability?
 *     This inspects registry metadata. PrivyBridge signs through Privy's own `standardWallet`.
 *  2. Does Kora co-sign a v0 transaction signed by that wallet? The page builds a memo transaction with Kora's
 *     address as fee payer, has the Privy wallet sign it, then calls Kora's `signTransaction`.
 * Env: NEXT_PUBLIC_PRIVY_APP_ID, NEXT_PUBLIC_KORA_RPC (Kora JSON-RPC URL), NEXT_PUBLIC_DEVNET_RPC.
 */
import { createSolanaRpc } from "@solana/kit";
import { getWallets } from "@wallet-standard/app";
import dynamic from "next/dynamic";
import { useState } from "react";
import { checkKoraCosign } from "~/auth/kora-check";
import { checkPrivyRegistry } from "~/auth/privy-registry-check";
import { type PrivyApi, usePrivyApi } from "./privy-context";

const PrivyRoot = dynamic(() => import("./PrivyBridge"), { ssr: false });

async function koraCheck(privy: PrivyApi, log: (s: string) => void) {
  const koraUrl = process.env.NEXT_PUBLIC_KORA_RPC;
  const devnetUrl = process.env.NEXT_PUBLIC_DEVNET_RPC;
  if (!koraUrl || !devnetUrl) throw new Error("Set NEXT_PUBLIC_KORA_RPC and NEXT_PUBLIC_DEVNET_RPC.");
  if (!privy.address || !privy.signTransaction) throw new Error("Sign in with a Privy wallet first.");
  const devnet = createSolanaRpc(devnetUrl);
  const payer = await checkKoraCosign({
    koraUrl,
    trader: privy.address,
    getBlockhash: async () => (await devnet.getLatestBlockhash().send({ abortSignal: AbortSignal.timeout(10_000) })).value,
    sign: privy.signTransaction,
    getAuthToken: privy.getIdentityToken,
  });
  log(`Kora co-signed the original Privy-signed v0 memo as fee payer ${payer}. PASS`);
}

function Checks() {
  const privy = usePrivyApi();
  const [lines, setLines] = useState<string[]>([]);
  const log = (s: string) => setLines(l => [...l, s]);
  return (
    <main className="space-y-3 p-6 text-sm">
      <button
        type="button"
        className="rounded border px-3 py-2"
        onClick={() => {
          const wallets = getWallets().get();
          const names = wallets.map(wallet => wallet.name);
          log(`Wallet Standard registry lists: ${names.join(", ") || "(none)"}`);
          log(checkPrivyRegistry(wallets, privy?.registryWallet ?? null, privy?.address ?? null));
        }}
      >
        Check 1: registry discovery
      </button>
      <button type="button" className="rounded border px-3 py-2" disabled={!privy?.signTransaction} onClick={() => void koraCheck(privy!, log).catch(e => log(`Error: ${String(e)}`))}>
        Check 2: Kora co-sign
      </button>
      <button type="button" className="rounded border px-3 py-2" onClick={() => void privy?.sendCode(prompt("Email") ?? "").then(() => privy.loginWithCode(prompt("Code") ?? ""))}>
        Log in with email code
      </button>
      {privy?.walletSetup === "preparing" && <p role="status">Preparing your Solana wallet…</p>}
      {privy?.walletSetup === "failed" && (
        <div className="space-y-2">
          <p role="alert">Could not set up your Solana wallet.</p>
          <button type="button" className="rounded border px-3 py-2" onClick={() => void privy.retryWalletSetup()}>
            Retry wallet setup
          </button>
        </div>
      )}
      <pre>{lines.join("\n")}</pre>
    </main>
  );
}

export function PrivyCheck() {
  const id = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  return id ? (
    <PrivyRoot appId={id}>
      <Checks />
    </PrivyRoot>
  ) : (
    <p className="p-6">Set NEXT_PUBLIC_PRIVY_APP_ID, NEXT_PUBLIC_KORA_RPC and NEXT_PUBLIC_DEVNET_RPC.</p>
  );
}
