"use client";

/**
 * The Streamer console (phase 1). A curated Streamer connects their wallet, links a Stream with a one-time code,
 * and asks for Up or down or a mirrored pair. Every request is signed in the wallet and checked by the Crank.
 * The menu has no side, no threshold and no price: the Streamer picks the moment.
 */
import { getWallets } from "@wallet-standard/app";
import { useEffect, useMemo, useState } from "react";
import { ACCOUNT_BROWSER_BASE, createAccountClient } from "~/auth/account-client";
import { listSolanaWallets, type StdWallet } from "~/auth/wallet-signin";
import { type ConsoleStream, createConsoleClient, type MessageSigner, type OpenChoice, streamsOwnedBy } from "~/streams/console-client";
import { openNow } from "~/streams/open-now";
import { StreamerAttributionPanel } from "./StreamerAttributionPanel";
import { StreamerBroadcast } from "./StreamerBroadcast";
import { Badge, card, fieldClass, ghostButton, hair, inkButton } from "./kit";

const MENU: { choice: OpenChoice; label: string; note: string }[] = [
  { choice: "updown-5", label: "Up or down, 5 min", note: "Will the coin be higher in 5 minutes?" },
  { choice: "updown-15", label: "Up or down, 15 min", note: "Will the coin be higher in 15 minutes?" },
  { choice: "pair-20", label: "Market cap pair, -20% and +20%", note: "Two markets open together, one each side of today's market cap." },
  { choice: "pair-50", label: "Market cap pair, -50% and 2x", note: "Two markets open together, one each side of today's market cap." },
];

/** Set when the Streamer signs their own openings on the fork (ticket 23); absent, the Crank opens the market (Predict path). */
export type ForkSettings = { collateralMint: string; readingsProgram: string; rpcUrl: string };

async function latestBlockhash(rpcUrl: string) {
  const r = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "confirmed" }] }) });
  const v = ((await r.json()) as { result: { value: { blockhash: string; lastValidBlockHeight: number } } }).result.value;
  return { blockhash: v.blockhash, lastValidBlockHeight: BigInt(v.lastValidBlockHeight) };
}

export function StreamerConsole({ crankUrl, accountUrl, fork }: { crankUrl?: string; accountUrl?: string; fork?: ForkSettings }) {
  const client = useMemo(() => (crankUrl ? createConsoleClient(crankUrl) : null), [crankUrl]);
  const accountClient = useMemo(() => accountUrl ? createAccountClient(ACCOUNT_BROWSER_BASE) : null, [accountUrl]);
  const [wallets, setWallets] = useState<StdWallet[]>([]);
  const [signer, setSigner] = useState<(MessageSigner & { signTransaction?: (tx: Uint8Array) => Promise<Uint8Array> }) | null>(null);
  const [streams, setStreams] = useState<ConsoleStream[]>([]);
  const [form, setForm] = useState({ platformUrl: "", mint: "", coin: "" });
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const reg = getWallets();
    const sync = () => setWallets(listSolanaWallets(reg.get() as unknown as StdWallet[]).filter(w => "solana:signMessage" in w.features));
    sync();
    const off = [reg.on("register", sync), reg.on("unregister", sync)];
    return () => off.forEach(f => f());
  }, []);

  const mine = streamsOwnedBy(streams, signer?.address);
  const refresh = async () => client && setStreams(await client.streams().catch(() => []));
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const run = async (f: () => Promise<string | null>) => {
    setBusy(true);
    setNote(null);
    try {
      setNote(await f());
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  const connect = (w: StdWallet) =>
    run(async () => {
      const { accounts } = await w.features["standard:connect"].connect();
      const account = accounts[0] ?? w.accounts[0];
      if (!account) throw new Error("The wallet returned no account");
      setSigner({
        address: account.address,
        signMessage: async m => (await w.features["solana:signMessage"].signMessage({ account, message: m }))[0].signature as Uint8Array,
        signTransaction: w.features["solana:signTransaction"]
          ? async tx => (await w.features["solana:signTransaction"].signTransaction({ account, transaction: tx, chain: "solana:devnet" }))[0].signedTransaction as Uint8Array
          : undefined,
      });
      return null;
    });

  if (!client) return <p className="p-6">The Streamer console is not set up here yet (NEXT_PUBLIC_STREAMER_URL).</p>;

  return (
    <main className="mx-auto w-full max-w-xl space-y-4 p-4 pb-24">
      <h1 className="text-xl font-semibold">Streamer console</h1>
      <p className="text-sm">Pick when a market opens. You never pick a side. Demo markets on a test network.</p>

      {!signer ? (
        <section className={`${card} space-y-2 p-3`}>
          <h2 className="font-semibold">Sign in with your wallet</h2>
          {wallets.length === 0 && <p className="text-sm">No Solana wallet found in this browser.</p>}
          {wallets.map(w => (
            <button key={w.name} type="button" disabled={busy} onClick={() => void connect(w)} className={`${ghostButton} w-full justify-start gap-2`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.icon} alt="" className="size-5" />
              {w.name}
            </button>
          ))}
        </section>
      ) : (
        <>
          <p className="text-sm">Signed in as <span className="font-mono">{signer.address.slice(0, 4)}…{signer.address.slice(-4)}</span></p>

          {accountClient && <StreamerAttributionPanel key={signer.address} client={accountClient} signer={signer} />}
          <section className={`${card} space-y-2 p-3`}>
            <h2 className="font-semibold">Link a Stream</h2>
            <input aria-label="Stream URL" className={fieldClass} placeholder="https://www.twitch.tv/you" value={form.platformUrl} onChange={e => setForm({ ...form, platformUrl: e.target.value })} />
            <input aria-label="Coin mint" className={fieldClass} placeholder="Coin mint address" value={form.mint} onChange={e => setForm({ ...form, mint: e.target.value.trim() })} />
            <input aria-label="Ticker" className={fieldClass} placeholder="$TICKER" value={form.coin} onChange={e => setForm({ ...form, coin: e.target.value.trim() })} />
            <button
              type="button"
              disabled={busy || !form.platformUrl || !form.mint || !form.coin}
              className={inkButton}
              onClick={() =>
                void run(async () => {
                  const r = await client.register(signer, form);
                  if (!r.registered) return r.message;
                  setCodes(c => ({ ...c, [r.stream.id]: r.stream.code }));
                  return `Put ${r.stream.code} in your stream title or description, then press Check.`;
                })
              }
            >
              Link this Stream
            </button>
          </section>

          {mine.map(s => (
            <section key={s.id} className={`${card} space-y-3 p-3`}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">{s.coin ?? s.mint.slice(0, 6)} on {s.platform}</h2>
                {s.verified ? <Badge tone="live">Verified</Badge> : <Badge tone="warn">Not verified</Badge>}
              </div>
              {!s.verified && (
                <div className="space-y-2 text-sm">
                  {codes[s.id] && <p>Your code: <b className="font-mono">{codes[s.id]}</b>. Put it in the stream title or description. Pump.fun streams of a coin you created verify on their own.</p>}
                  <button
                    type="button"
                    disabled={busy}
                    className={ghostButton}
                    onClick={() => void run(async () => {
                      const r = await client.verify(s.id);
                      return r.verified ? "Verified." : r.reason;
                    })}
                  >
                    Check
                  </button>
                </div>
              )}
              {s.verified && (
                <div className="grid gap-2">
                  {MENU.map(m => {
                    const kind = m.choice.startsWith("updown") ? "updown" : "pair";
                    const open = s.openMarkets?.find(o => o.choice.startsWith(kind));
                    return (
                      <button
                        key={m.choice}
                        type="button"
                        disabled={busy || !!open || s.ended}
                        className={`gl-press min-h-12 rounded-[6px] border px-3 text-left text-sm ${hair} disabled:opacity-50`}
                        onClick={() => void run(async () => {
                          const r = await client.open(signer, s.id, m.choice);
                          return r.opened ? (fork ? "Requested. In about two minutes press Open now." : "Requested. The market opens in about two minutes.") : r.message;
                        })}
                      >
                        <b>{m.label}</b>
                        <span className="block text-xs opacity-70">{open ? `One is already open (until ${new Date(open.endPinnedAt * 1000).toLocaleTimeString()}).` : m.note}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {s.verified && <StreamerBroadcast streamId={s.id} />}
              {s.verified && fork && (s.openMarkets?.length ?? 0) > 0 && (
                <div className="space-y-1 text-sm">
                  <p>Requested. When the opening price has been read, press Open now: your wallet signs it and the fee is covered.</p>
                  <button
                    type="button"
                    disabled={busy || !signer.signTransaction}
                    className={inkButton}
                    onClick={() =>
                      void run(async () => {
                        const r = await openNow(
                          { client, wallet: { address: signer.address, signTransaction: signer.signTransaction! }, collateralMint: fork.collateralMint, readingsProgram: fork.readingsProgram, coin: s.coin ?? s.mint.slice(0, 6), getBlockhash: () => latestBlockhash(fork.rpcUrl), now: () => Math.floor(Date.now() / 1000) },
                          s.id,
                        );
                        return "signature" in r ? `Open. Transaction ${r.signature.slice(0, 8)}…` : "waiting" in r ? r.waiting : r.refused;
                      })
                    }
                  >
                    Open now
                  </button>
                  {!signer.signTransaction && <p className="text-xs opacity-70">This wallet cannot sign transactions.</p>}
                </div>
              )}
            </section>
          ))}
        </>
      )}
      {note && <p role="status" className="text-sm">{note}</p>}
    </main>
  );
}
