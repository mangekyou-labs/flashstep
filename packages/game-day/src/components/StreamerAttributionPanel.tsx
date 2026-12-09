"use client";

import { useState } from "react";
import type { AccountClient, StreamerAttribution } from "~/auth/account-client";
import type { MessageSigner } from "~/streams/console-client";
import { card, ghostButton } from "./kit";

export function StreamerAttributionPanel({ client, signer }: { client: AccountClient; signer: MessageSigner }) {
  const [stats, setStats] = useState<StreamerAttribution>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setBusy(true);
    setError("");
    try {
      if ((await client.me())?.wallet !== signer.address) {
        const { message } = await client.challenge(signer.address);
        const bytes = await signer.signMessage(new TextEncoder().encode(message));
        const signature = btoa(String.fromCharCode(...bytes));
        await client.wallet({ address: signer.address, message, signature });
      }
      setStats(await client.streamerAttribution(signer.address));
    } catch {
      setStats(undefined);
      setError("Couldn’t load your attribution stats.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${card} space-y-2 p-3`}>
      <h2 className="font-semibold">Traders you brought</h2>
      {stats && (
        <>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
            <dt>First-touch Traders</dt><dd>{stats.traders}</dd>
            {stats.volume && (
              <>
                <dt>Games volume</dt><dd>{stats.volume.game} USDC</dd>
                <dt>Demo volume</dt><dd>{stats.volume.demo} Demo USDC</dd>
              </>
            )}
          </dl>
          {stats.volume
            ? <p className="text-xs">Confirmed before {new Date(stats.volume.through).toISOString().slice(0, 16).replace("T", " ")} UTC</p>
            : <p className="text-sm">Confirmed trade volume unavailable.</p>}
        </>
      )}
      {error && <p role="status" className="text-sm">{error}</p>}
      <button type="button" className={ghostButton} disabled={busy} onClick={() => void load()}>
        {stats ? "Refresh stats" : "Load attribution stats"}
      </button>
    </section>
  );
}
