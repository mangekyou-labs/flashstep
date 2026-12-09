/**
 * Browser side of the Slate service: one SSE stream, and a 5 s poll of the cached JSON if the
 * stream can't open or drops. Browsers only ever talk to the Slate service, never to Jupiter.
 */
import type { SlateGame, TeamEntry } from "~/screen-model";

export type SlatePayload = { now: number; games: SlateGame[]; sources: { prices: { stale: boolean }; scores: { stale: boolean } } };

export const chainKinds = ["position", "market", "reading", "result"] as const;
export type ChainKind = (typeof chainKinds)[number];
export type ChainUpdate = { kind: ChainKind; pubkey: string; slot: number; data: string };

export type SlateClientDeps = {
  url: string;
  /** Game ids the Trader holds, so the service keeps polling them at the live rate. */
  held?: string[];
  wallet?: string;
  onChain?: (update: ChainUpdate) => void;
  onChainReady?: () => void;
  startChainFallback?: () => () => void;
  onPayload: (p: SlatePayload) => void;
  onDown: () => void;
  EventSourceCtor?: typeof EventSource;
  fetchFn?: typeof fetch;
  pollMs?: number;
};

export function connectSlate(d: SlateClientDeps): () => void {
  const qs = d.held?.length ? `?held=${encodeURIComponent(d.held.join(","))}` : "";
  const streamQs = d.wallet ? `${qs || "?"}${qs ? "&" : ""}wallet=${encodeURIComponent(d.wallet)}` : qs;
  const ES = d.EventSourceCtor ?? (typeof EventSource === "undefined" ? undefined : EventSource);
  const doFetch = d.fetchFn ?? fetch;
  let closed = false;
  let es: EventSource | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  let stopFallback: (() => void) | undefined;
  const startFallback = () => {
    if (!closed && !stopFallback) stopFallback = d.startChainFallback?.();
  };
  const handshake = d.startChainFallback ? setTimeout(startFallback, 3000) : undefined;

  const poll = async () => {
    try {
      const r = await doFetch(`${d.url}/slate${qs}`);
      if (!r.ok) throw new Error(String(r.status));
      if (!closed) d.onPayload((await r.json()) as SlatePayload);
    } catch {
      if (!closed) d.onDown();
    }
  };
  const startPolling = () => {
    if (timer || closed) return;
    void poll();
    timer = setInterval(poll, d.pollMs ?? 5000);
  };

  if (!ES) {
    startPolling();
    startFallback();
  } else {
    es = new ES(`${d.url}/stream${streamQs}`);
    es.addEventListener("chain", e => {
      try {
        const { up } = JSON.parse((e as MessageEvent<string>).data);
        if (typeof up !== "boolean" || closed) return;
        clearTimeout(handshake);
        if (!up) startFallback();
        else {
          stopFallback?.();
          stopFallback = undefined;
          d.onChainReady?.();
        }
      } catch {
        // Ignore malformed status messages.
      }
    });
    for (const kind of chainKinds) es.addEventListener(kind, e => {
      try {
        const { pubkey, slot, data } = JSON.parse((e as MessageEvent<string>).data);
        if (!closed && typeof pubkey === "string" && Number.isSafeInteger(slot) && slot >= 0 && typeof data === "string") {
          d.onChain?.({ kind, pubkey, slot, data });
        }
      } catch {
        // Ignore malformed account messages.
      }
    });
    es.addEventListener("slate", e => {
      if (timer) clearInterval(timer), (timer = undefined);
      d.onPayload(JSON.parse((e as MessageEvent<string>).data) as SlatePayload);
    });
    es.onerror = () => {
      d.onDown();
      startFallback();
      startPolling(); // EventSource retries itself; the poll covers the gap and stops at the next push
    };
  }
  return () => {
    closed = true;
    es?.close();
    clearTimeout(handshake);
    stopFallback?.();
    if (timer) clearInterval(timer);
  };
}

type RegistryTeam = { slug: string; name: string; aliases?: string[]; entries?: { league: string }[] };

/** The Team registry, for the Team search. An empty list if the service can't answer. */
export async function fetchTeams(url: string, fetchFn: typeof fetch = fetch): Promise<TeamEntry[]> {
  try {
    const r = await fetchFn(`${url}/teams`);
    if (!r.ok) return [];
    const { teams } = (await r.json()) as { teams: RegistryTeam[] };
    return teams.map(t => ({
      slug: t.slug,
      name: t.name,
      aliases: t.aliases ?? [],
      leagues: [...new Set((t.entries ?? []).map(e => e.league))],
    }));
  } catch {
    return [];
  }
}

/** Game ids Jupiter suggests for a wallet, already kept to the Slate. Empty when signed out or on any failure. */
export async function fetchSuggested(url: string, pubkey: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  try {
    const r = await fetchFn(`${url}/suggested/${encodeURIComponent(pubkey)}`);
    if (!r.ok) return [];
    return ((await r.json()) as { ids: string[] }).ids;
  } catch {
    return [];
  }
}
