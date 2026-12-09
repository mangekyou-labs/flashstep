"use client";

import { useState } from "react";
import type { AccountClient } from "~/auth/account-client";
import { buildCard } from "~/share/card";
import type { Recap, RecapResult } from "~/share/recap";
import { ShareCardPreview, ShareSheet } from "./ShareSheet";
import { card, ghostButton, inkButton, Sheet } from "./kit";

export function GameDayRecap({ client, wallet }: { client: AccountClient; wallet: string }) {
  const [result, setResult] = useState<RecapResult>();
  const [shared, setShared] = useState<{ id: string; recap: Recap }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setBusy(true);
    setError("");
    try {
      setResult(await client.recap(wallet));
    } catch {
      setResult(undefined);
      setError("Couldn’t load your recap.");
    } finally {
      setBusy(false);
    }
  }

  async function share(date: string) {
    setBusy(true);
    setError("");
    try {
      setShared(await client.shareRecap(wallet, date));
    } catch {
      setError("Couldn’t create the share link. Refresh your recap and try again.");
    } finally {
      setBusy(false);
    }
  }

  const spec = result?.status === "ready" ? { kind: "recap" as const, recap: result.recap } : undefined;
  return (
    <section aria-label="Game-day recap" className={`${card} space-y-2 p-3`}>
      <h2 className="font-semibold">Game-day recap</h2>
      {spec && <ShareCardPreview label="Your recap" preview={buildCard(spec)} />}
      {result?.status === "unavailable" && <p role="status" className="text-sm">Settled-position history for {result.date} is unavailable.</p>}
      {result?.status === "empty" && <p role="status" className="text-sm">No positions settled for you on the game day that began {result.date}.</p>}
      {error && <p role="status" className="text-sm">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ghostButton} disabled={busy} onClick={() => void load()}>{result ? "Refresh recap" : "View previous game day"}</button>
        {spec && <button type="button" className={inkButton} disabled={busy} onClick={() => void share(spec.recap.date)}>Share recap</button>}
      </div>
      {shared && (
        <Sheet title="Share recap" onClose={() => setShared(undefined)}>
          <ShareSheet kind="recap" id={shared.id} options={[{ label: "Game-day recap", spec: { kind: "recap", recap: shared.recap } }]} />
        </Sheet>
      )}
    </section>
  );
}
