import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { decodeMarketResult } from "~/games/market-result";
import type { MarketOutcome } from "~/screen-model";
import { type ChainTarget, readProgramSnapshot, subscribeChainRpc } from "~/slate/chain-rpc";
import type { ChainKind, ChainUpdate } from "~/slate/client";

type Accounts = Record<string, ChainUpdate>;
type State = Record<Exclude<ChainKind, "result">, Accounts>;
const empty: State = { position: {}, market: {}, reading: {} };

export function useLiveChain(wallet: string | undefined, targets: ChainTarget[]) {
  const [state, setState] = useState<State>(empty);
  const [positionOwner, setPositionOwner] = useState(wallet);
  const [positionSnapshotSlot, setPositionSnapshotSlot] = useState<number>();
  const [marketResults, setMarketResults] = useState<Record<string, MarketOutcome>>({});
  const [resultRevision, setResultRevision] = useState(0);
  const scope = useRef<AbortController | null>(null);
  const snapshotSlots = useRef<Partial<Record<keyof State, number>>>({});

  const merge = useCallback((kind: keyof State, accounts: ChainUpdate[], snapshotSlot?: number) => {
    const latest = snapshotSlots.current[kind] ?? -1;
    if (snapshotSlot !== undefined) {
      if (snapshotSlot <= latest) return;
      snapshotSlots.current[kind] = snapshotSlot;
    }
    setState(prev => {
      const current = prev[kind];
      const next = snapshotSlot === undefined
        ? { ...current }
        : Object.fromEntries(Object.entries(current).filter(([, account]) => account.slot >= snapshotSlot));
      for (const account of accounts) {
        if (account.slot < latest) continue;
        const previous = next[account.pubkey];
        if (!previous || account.slot > previous.slot || (snapshotSlot === undefined && account.slot === previous.slot)) {
          next[account.pubkey] = account;
        }
      }
      return { ...prev, [kind]: next };
    });
  }, []);

  const receive = useCallback((update: ChainUpdate) => {
    if (update.kind !== "result") return merge(update.kind, [update]);
    try {
      const record = decodeMarketResult(Uint8Array.from(atob(update.data), c => c.charCodeAt(0)));
      if (record) setMarketResults(prev => ({ ...prev, [record.marketIdHash]: record.outcome }));
    } catch {
      // Malformed or closed result account.
    }
  }, [merge]);

  const seed = useCallback((target: ChainTarget) => {
    if (target.kind === "result") {
      setResultRevision(revision => revision + 1);
      return;
    }
    const kind = target.kind;
    const signal = scope.current?.signal;
    if (!signal) return;
    void readProgramSnapshot(target, signal).then(({ slot, accounts }) => {
      if (signal.aborted) return;
      merge(kind, accounts, slot);
      if (kind === "position") setPositionSnapshotSlot(prev => Math.max(prev ?? 0, slot));
    }).catch(() => {
      // Preserve the previous snapshot while notifications continue.
    });
  }, [merge]);

  const onReady = useCallback(() => targets.forEach(seed), [seed, targets]);
  const startFallback = useCallback(() => subscribeChainRpc(targets, receive, undefined, seed), [receive, seed, targets]);

  useEffect(() => {
    const ownerScope = new AbortController();
    scope.current = ownerScope;
    delete snapshotSlots.current.position;
    setPositionSnapshotSlot(undefined);
    setPositionOwner(wallet);
    setState(prev => ({ ...prev, position: {} }));
    return () => ownerScope.abort();
  }, [wallet, targets]);

  return useMemo(() => ({
    positions: positionOwner === wallet ? state.position : empty.position,
    positionSnapshotSlot: positionOwner === wallet ? positionSnapshotSlot : undefined,
    markets: state.market,
    readings: state.reading,
    marketResults,
    setMarketResults,
    resultRevision,
    receive,
    onReady,
    startFallback,
  }), [marketResults, onReady, positionOwner, positionSnapshotSlot, receive, resultRevision, startFallback, state, wallet]);
}
