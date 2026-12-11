"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Balances } from "~/auth/balances";
import { type FirstTradeSheet, firstTradeSheet } from "~/auth/sheets";
import { getUsdcPlan, topUpPlan } from "~/auth/swap";
import type { StdWallet } from "~/auth/wallet-signin";
import type { PrivyApi } from "./privy-context";
import { Sheet, ghostButton, hair, inkButton, fieldClass, num } from "./kit";

const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

export function SignInSheet(p: {
  onClose: () => void;
  privy: PrivyApi | null;
  wallets: StdWallet[];
  inAppBrowser?: boolean;
  /** After Privy login: exchanges its access token for our session. */
  onPrivyLoggedIn: () => Promise<void>;
  onWallet: (w: StdWallet) => Promise<void>;
}) {
  const [step, setStep] = useState<"email" | "code" | "wallet">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exchangeStarted = useRef(false);
  const run = useCallback(async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }, []);
  const walletAddress = p.privy?.address;
  const walletSetup = p.privy?.walletSetup;
  const finishSignIn = p.onPrivyLoggedIn;
  useEffect(() => {
    if (step !== "wallet" || !walletAddress || exchangeStarted.current) return;
    exchangeStarted.current = true;
    void run(finishSignIn);
  }, [step, walletAddress, finishSignIn, run]);

  return (
    <Sheet title="Sign in" onClose={p.onClose}>
      <p className="mb-3 text-sm">Sign in to trade, claim and keep your Follows on every device.</p>
      {p.privy && step !== "code" && walletAddress ? (
        <button type="button" className={`${inkButton} mb-4 w-full`} disabled={busy} onClick={() => void run(finishSignIn)}>
          Continue with Solana wallet
        </button>
      ) : step !== "code" && walletSetup === "failed" ? (
        <div className="mb-4 space-y-2">
          <p role="alert" className="text-sm text-[#c0392b]">Could not set up your Solana wallet.</p>
          <button type="button" className={`${inkButton} w-full`} disabled={busy} onClick={() => void run(p.privy!.retryWalletSetup)}>
            Retry wallet setup
          </button>
        </div>
      ) : step === "wallet" || (step !== "code" && walletSetup === "preparing") ? (
        <p role="status" className="mb-4 text-sm">Preparing your Solana wallet…</p>
      ) : p.privy ? (
        <section aria-label="Email" className="mb-4 space-y-2">
          <h3 className="text-sm font-semibold">Continue with email</h3>
          {step === "email" ? (
            <form
              className="space-y-2"
              onSubmit={e => {
                e.preventDefault();
                void run(async () => {
                  await p.privy!.sendCode(email);
                  setStep("code");
                });
              }}
            >
              <input className={fieldClass} type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" aria-label="Email" value={email} onChange={e => setEmail(e.target.value)} required />
              <button type="submit" className={`${inkButton} w-full`} disabled={busy || !p.privy.ready}>
                Email me a code
              </button>
            </form>
          ) : (
            <form
              className="space-y-2"
              onSubmit={e => {
                e.preventDefault();
                void run(async () => {
                  await p.privy!.loginWithCode(code);
                  setStep("wallet");
                });
              }}
            >
              <input className={fieldClass} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" aria-label="Code" value={code} onChange={e => setCode(e.target.value)} required />
              <button type="submit" className={`${inkButton} w-full`} disabled={busy}>
                Sign in
              </button>
            </form>
          )}
          {p.privy.googleAllowed && step === "email" && (
            <button type="button" className={`${ghostButton} w-full`} disabled={busy} onClick={() => void run(() => p.privy!.loginWithGoogle())}>
              Continue with Google
            </button>
          )}
        </section>
      ) : (
        <p className="mb-4 text-sm">Email sign-in isn't set up here yet.</p>
      )}
      <section aria-label="Wallet" className="space-y-2">
        <h3 className="text-sm font-semibold">Use a wallet</h3>
        {p.wallets.length === 0 && <p className="text-sm">{p.inAppBrowser && p.privy ? "Continue with email to sign in from this browser." : "No Solana wallet found in this browser."}</p>}
        {p.wallets.map(w => (
          <button key={w.name} type="button" className={`${ghostButton} w-full justify-start gap-2`} disabled={busy} onClick={() => void run(() => p.onWallet(w))}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={w.icon} alt="" width={20} height={20} />
            {w.name}
          </button>
        ))}
      </section>
      {error && (
        <p role="alert" className="mt-3 text-sm text-[#c0392b]">
          {error}
        </p>
      )}
    </Sheet>
  );
}

export function FirstTradeSheetView(p: { kind: "stream" | "game"; onClose: () => void; onConfirm: () => Promise<void> }) {
  const s: FirstTradeSheet = firstTradeSheet(p.kind);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={s.title} onClose={p.onClose}>
      <ul className="mb-4 list-disc space-y-2 pl-5 text-sm">
        {s.lines.map(l => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <button
        type="button"
        className={`${inkButton} w-full`}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void p.onConfirm().finally(() => setBusy(false));
        }}
      >
        {s.confirm}
      </button>
    </Sheet>
  );
}

export function DepositSheet(p: {
  address: string;
  balances: Balances | null;
  solUsd: number | null;
  onClose: () => void;
  onGetUsdc: () => Promise<void>;
  onTopUp: () => Promise<void>;
}) {
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState<"usdc" | "sol" | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void QRCode.toString(p.address, { type: "svg", margin: 1 }).then(setQr);
  }, [p.address]);
  const lamports = p.balances?.lamports ?? null;
  const canGetUsdc = lamports !== null && getUsdcPlan({ lamports }) !== null;
  const canTopUp = lamports !== null && p.solUsd !== null && (p.balances?.usdc ?? 0) > 0 && topUpPlan({ lamports, solUsd: p.solUsd }) !== null;
  const missingBalance = p.balances ? "Unavailable" : "…";
  const run = (which: "usdc" | "sol", f: () => Promise<void>) => {
    setBusy(which);
    setError(null);
    f()
      .catch(e => setError(errText(e)))
      .finally(() => setBusy(null));
  };
  return (
    <Sheet title="Add USDC to trade Games" onClose={p.onClose}>
      <p className="mb-2 text-sm">Send USDC and a little SOL (for fees) on Solana to this address.</p>
      <div className="mx-auto mb-2 h-44 w-44 bg-white p-1" role="img" aria-label="QR code of your address" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className={`${num} mb-3 break-all rounded-[6px] border p-2 text-xs ${hair}`}>{p.address}</p>
      <button type="button" className={`${ghostButton} mb-3`} onClick={() => void navigator.clipboard?.writeText(p.address)}>
        Copy address
      </button>
      <p className={`${num} mb-3 text-xs`}>
        SOL {p.balances?.sol?.toFixed(4) ?? missingBalance} · USDC {p.balances?.usdc?.toFixed(2) ?? missingBalance}
      </p>
      <div className="space-y-2">
        <button type="button" className={`${inkButton} w-full`} disabled={!canGetUsdc || busy !== null} onClick={() => run("usdc", p.onGetUsdc)}>
          Get USDC (swap SOL, keeps about 0.02 SOL)
        </button>
        <button type="button" className={`${ghostButton} w-full`} disabled={!canTopUp || busy !== null} onClick={() => run("sol", p.onTopUp)}>
          Top up SOL to about 0.02 (gasless swap from USDC)
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-[#c0392b]">
          {error}
        </p>
      )}
    </Sheet>
  );
}
