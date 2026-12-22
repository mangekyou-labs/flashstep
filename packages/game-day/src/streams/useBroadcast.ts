"use client";

import { PREDICT_PROGRAM } from "@flashstep/predict-client";
import { useEffect, useMemo, useState } from "react";
import { type BroadcastMarket, type BroadcastState, type BroadcastStream, shownMarkets, watchBroadcastMarket } from "./broadcast";
import { subscribeBroadcastAccounts } from "./broadcast-rpc";

const crank = process.env.NEXT_PUBLIC_STREAMER_URL;
const rpc = process.env.NEXT_PUBLIC_DEVNET_RPC;
const ws = process.env.NEXT_PUBLIC_DEVNET_WS;
const emptyMarkets: BroadcastMarket[] = [];

async function readBroadcast(path: string, signal: AbortSignal): Promise<BroadcastStream | null> {
  const response = await fetch(`${crank}${path}`, { signal, cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Could not read the broadcast");
  return response.json() as Promise<BroadcastStream>;
}

export function useBroadcast(path: string | null) {
  const [catalogue, setCatalogue] = useState<{ path: string; stream: BroadcastStream | null } | null>(null);
  const [states, setStates] = useState<Record<string, BroadcastState>>({});
  const stream = catalogue?.path === path ? catalogue.stream : null;

  useEffect(() => {
    if (!path || !crank) return;
    const abort = new AbortController();
    let next: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const found = await readBroadcast(path, AbortSignal.any([abort.signal, AbortSignal.timeout(5_000)]));
        if (!abort.signal.aborted) setCatalogue({ path, stream: found });
      } catch {
        // A temporary service failure should not erase the last available markets.
      }
      if (!abort.signal.aborted) next = setTimeout(() => void refresh(), 3_000);
    };
    void refresh();
    return () => {
      abort.abort();
      clearTimeout(next);
    };
  }, [path]);

  const accountKey = JSON.stringify(stream ? shownMarkets(stream) : emptyMarkets);
  useEffect(() => {
    if (!rpc) return;
    const markets = JSON.parse(accountKey) as BroadcastMarket[];
    const subscribe = subscribeBroadcastAccounts(rpc, ws);
    const abort = new AbortController();
    const cleanups = markets.map(market => {
      let resolved: "no" | "split" | undefined;
      let checking = false;
      let retry = 0;
      const publish = (state: BroadcastState) => {
        if (abort.signal.aborted) return;
        setStates(current => {
          const prev = current[state.id];
          if (prev?.yes === state.yes && prev.outcome === state.outcome && prev.title === state.title) return current;
          return { ...current, [state.id]: state };
        });
      };
      return watchBroadcastMarket({
        market,
        now: () => Math.floor(Date.now() / 1000),
        subscribe,
        onMarket: state => {
          // Predict encodes Split as NO. Verify the keeper's marker after seeing the resolve.
          if (state.program !== PREDICT_PROGRAM || state.outcome !== "no") return publish(state);
          if (resolved) return publish({ ...state, outcome: resolved });
          publish({ ...state, outcome: undefined });
          if (checking || retry > Date.now()) return;
          checking = true;
          void readBroadcast(`/market/${state.id}`, AbortSignal.any([abort.signal, AbortSignal.timeout(5_000)]))
            .then(found => {
              const metadata = found?.markets[0];
              if (!metadata) return;
              resolved = metadata.split ? "split" : "no";
              publish({ ...state, outcome: resolved });
            })
            .catch(() => {})
            .finally(() => {
              checking = false;
              retry = Date.now() + 1_000;
            });
        },
      });
    });
    return () => {
      abort.abort();
      cleanups.forEach(stop => stop());
    };
  }, [accountKey]);

  const markets = useMemo(() => (JSON.parse(accountKey) as BroadcastMarket[]).flatMap(m => states[m.id] ? [{ ...states[m.id], ...m, outcome: states[m.id].outcome === "no" && m.split ? "split" : states[m.id].outcome }] : []), [accountKey, states]);
  return { stream, markets };
}
