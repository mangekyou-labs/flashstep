/**
 * Browser side of the Slate service: one SSE stream, and a 5 s poll of the cached JSON if the
 * stream can't open or drops. Browsers only ever talk to the Slate service, never to Jupiter.
 */
import type { SlateGame, TeamEntry } from "~/screen-model";

export type SlatePayload = { now: number; games: SlateGame[]; sources: { prices: { stale: boolean }; scores: { stale: boolean } } };

export type SlateClientDeps = {
  url: string;
  /** Game ids the Trader holds, so the service keeps polling them at the live rate. */
  held?: string[];
  onPayload: (p: SlatePayload) => void;
  onDown: () => void;
  EventSourceCtor?: typeof EventSource;
  fetchFn?: typeof fetch;
  pollMs?: number;
};

export function connectSlate(d: SlateClientDeps): () => void {
  const qs = d.held?.length ? `?held=${encodeURIComponent(d.held.join(","))}` : "";
  const ES = d.EventSourceCtor ?? (typeof EventSource === "undefined" ? undefined : EventSource);
  const doFetch = d.fetchFn ?? fetch;
  let closed = false;
  let es: EventSource | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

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

  if (!ES) startPolling();
  else {
    es = new ES(`${d.url}/stream${qs}`);
    es.addEventListener("slate", e => {
      if (timer) clearInterval(timer), (timer = undefined);
      d.onPayload(JSON.parse((e as MessageEvent<string>).data) as SlatePayload);
    });
    es.onerror = () => {
      d.onDown();
      startPolling(); // EventSource retries itself; the poll covers the gap and stops at the next push
    };
  }
  return () => {
    closed = true;
    es?.close();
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
