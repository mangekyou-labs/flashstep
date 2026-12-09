"use client";

import { useEffect, useRef, useState } from "react";
import { type Action, buildScreen, initialUi, isUiAction, reduceUi, type Snapshot, type TabId } from "~/screen-model";
import type { ForkLocalOrder } from "~/streams/fork-local";
import { GameDayScreen } from "./GameDayScreen";

const ENDPOINT = "/api/fork-local";

export function LocalForkGameDay({ tab }: { tab: TabId }) {
  const [ui, setUi] = useState(() => initialUi({ tab }));
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    const abort = new AbortController();
    const poll = async () => {
      try {
        const response = await fetch(ENDPOINT, { signal: abort.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const latest: Snapshot = await response.json();
        if (!abort.signal.aborted) {
          setSnapshot(latest);
          setUnavailable(false);
        }
      } catch {
        if (!abort.signal.aborted) setUnavailable(true);
      }
    };
    void poll();
    const timer = setInterval(poll, 1500);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, []);

  if (unavailable) return <p className="p-6">The local fork is unavailable. Check the validator and local configuration.</p>;
  if (!snapshot) return <p className="p-6">Loading the local fork…</p>;

  function dispatch(action: Action) {
    if (isUiAction(action)) return setUi(current => reduceUi(current, action));
    if (inFlight.current) return;
    if (action.type !== "claim-market" && !((action.type === "buy" || action.type === "sell") && action.target.kind === "market")) return;
    const id = action.type === "claim-market" ? action.marketId : action.target.id;
    const held = snapshot?.streams[0]?.markets.find(m => m.id === id)?.position?.side;
    const side = ui.detail?.kind === "market" ? ui.detail.side ?? held ?? "YES" : held ?? "YES";
    const order: ForkLocalOrder = {
      id, side, slippagePct: ui.slippagePct,
      type: action.type === "claim-market" ? "claim" : action.type,
      amount: action.type === "buy" ? action.amount : 0,
    };
    inFlight.current = true;
    setToast("Submitting the local order…");
    void fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(order) })
      .then(async r => {
        if (!r.ok) return setToast("The local order did not go through.");
        const result: { confirmed: boolean } = await r.json();
        setToast(result.confirmed ? "Confirmed on the local validator." : "Sent to the local validator. Awaiting confirmation.");
      })
      .catch(() => setToast("The local validator is unavailable."))
      .finally(() => { inFlight.current = false; });
  }

  return <GameDayScreen view={buildScreen(snapshot, ui)} dispatch={dispatch} toast={toast} />;
}
