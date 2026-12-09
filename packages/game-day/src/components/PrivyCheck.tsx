"use client";

/**
 * Build checks for ticket 10, run by a person with a Privy app and a Kora node (neither exists in CI):
 *  1. Does the kit wallet plugin's registry (Wallet Standard `getWallets()`) list Privy's wallet on its own?
 *     If not, the app uses Privy's own `standardWallet` as the signer (what PrivyBridge does).
 *  2. Does Kora co-sign a v0 transaction signed by that wallet? The page builds a memo transaction with Kora's
 *     address as fee payer, has the Privy wallet sign it, then calls Kora's `signTransaction`.
 * Env: NEXT_PUBLIC_PRIVY_APP_ID, NEXT_PUBLIC_KORA_RPC (Kora JSON-RPC URL), NEXT_PUBLIC_DEVNET_RPC.
 */
import {
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createSolanaRpc,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getWallets } from "@wallet-standard/app";
import dynamic from "next/dynamic";
import { useState } from "react";
import { type PrivyApi, usePrivyApi } from "./privy-context";

const PrivyRoot = dynamic(() => import("./PrivyBridge"), { ssr: false });
const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

async function koraCheck(privy: PrivyApi, log: (s: string) => void) {
  const koraRpc = process.env.NEXT_PUBLIC_KORA_RPC!;
  const devnet = createSolanaRpc(process.env.NEXT_PUBLIC_DEVNET_RPC!);
  const payer = (await (await fetch(koraRpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getPayerSigner", params: [] }) })).json()).result.signer_address as string;
  log(`Kora fee payer ${payer}`);
  const { value: blockhash } = await devnet.getLatestBlockhash().send();
  const userAddress = address(privy.address!);
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    m => setTransactionMessageFeePayer(address(payer), m),
    m => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    m => appendTransactionMessageInstruction({ programAddress: MEMO, accounts: [{ address: userAddress, role: 3 }], data: new TextEncoder().encode("privy+kora check") }, m),
  );
  const unsigned = getTransactionEncoder().encode(compileTransaction(msg));
  const signed = await privy.signTransaction!(Uint8Array.from(unsigned), "solana:devnet");
  log("Privy signed the v0 transaction");
  const b64 = btoa(String.fromCharCode(...signed));
  const r = await (await fetch(koraRpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "signTransaction", params: [{ transaction: b64 }] }) })).json();
  log(r.error ? `Kora refused: ${JSON.stringify(r.error)}` : "Kora co-signed. PASS");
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
          const names = getWallets()
            .get()
            .map(w => w.name);
          log(`Wallet Standard registry lists: ${names.join(", ") || "(none)"}`);
          log(names.some(n => /privy/i.test(n)) ? "Check 1: Privy is discovered by the registry" : "Check 1: Privy is NOT in the registry; use its standardWallet as the signer (current behaviour)");
          log(`Privy wallet address: ${privy?.address ?? "(not signed in)"}; signTransaction: ${privy?.signTransaction ? "yes" : "no"}`);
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
