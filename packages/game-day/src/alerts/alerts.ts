/**
 * Alerts: what a signed-in Trader asked to be told, checked against the live Snapshot.
 * Pure. The caller keeps `AlertMemory` (so a notice fires once) and shows the notices.
 * Settings are set in the account menu and are off until the Trader turns them on.
 */
import { gameStates, streamStates } from "~/screen-model/derive";
import type { Result, Side, Snapshot, StreamSource } from "~/screen-model/types";
import { REHEARSAL } from "~/streams/rehearsal";

export type PriceAlert = { id: string; kind: "game" | "market"; targetId: string; result?: Result; side?: Side; cents: number; dir: "above" | "below" };
export type AlertPrefs = { settle: boolean; prices: PriceAlert[] };
export const NO_ALERTS: AlertPrefs = { settle: false, prices: [] };

/** What has already been told or last seen: settled position ids and market ids, and the last price per rule. */
export type AlertMemory = { told?: string[]; last?: Record<string, number> };
export type Notice = { key: string; title: string; body: string; href: string };

export type OpenTarget = { kind: "game" | "market"; id: string };
/** A notification opens the market's detail: the app reads `?open=game:<id>` or `?open=market:<id>` on load. */
export const deepLink = (t: OpenTarget): string => `/?open=${t.kind}:${encodeURIComponent(t.id)}`;
export function openFromSearch(search: string): OpenTarget | null {
  const v = new URLSearchParams(search).get("open");
  const m = /^(game|market):(.+)$/.exec(v ?? "");
  return m ? { kind: m[1] as OpenTarget["kind"], id: m[2] } : null;
}

/** Stream markets with how a notice or a choice about each one starts. */
const labelledMarkets = (snap: Snapshot) => streamStates(snap).flatMap(s => s.markets.map(m => ({ ...m, demo: demoLabel(s.src) })));
const demoLabel = (s: StreamSource) => (s.synthetic ? `Demo · ${REHEARSAL.label}` : "Demo");

const sideName = (s: Side) => (s === "YES" ? "Yes" : "No");
const outcomeName = (o: "yes" | "no" | "split") => (o === "split" ? "as a Split" : sideName(o === "yes" ? "YES" : "NO"));

export function evaluateAlerts(prefs: AlertPrefs, snap: Snapshot, memory: AlertMemory): { notices: Notice[]; memory: AlertMemory } {
  const told = new Set(memory.told ?? []);
  const last = { ...(memory.last ?? {}) };
  const notices: Notice[] = [];
  const games = gameStates(snap);
  const streams = labelledMarkets(snap);

  if (prefs.settle) {
    for (const g of games) {
      const fresh = g.settledHeld.filter(p => !told.has(`pos:${p.id}`));
      if (fresh.length === 0) continue;
      fresh.forEach(p => told.add(`pos:${p.id}`));
      notices.push({
        key: `game:${g.id}:${fresh.map(p => p.id).join(",")}`,
        title: `${g.src.home} v ${g.src.away} is ready to claim`,
        body: "Open the Game to claim your USDC.",
        href: deepLink({ kind: "game", id: g.id }),
      });
    }
    for (const m of streams) {
      const o = m.src.outcome;
      if (!o || !m.src.position || told.has(`mkt:${m.id}`)) continue;
      told.add(`mkt:${m.id}`);
      notices.push({
        key: `market:${m.id}`,
        title: `${m.demo}: ${m.src.title} settled ${outcomeName(o)}`,
        body: "Open the market to see your Demo USDC.",
        href: deepLink({ kind: "market", id: m.id }),
      });
    }
  }

  for (const r of prefs.prices) {
    let now: number | undefined;
    let title = "";
    if (r.kind === "game") {
      const g = games.find(x => x.id === r.targetId);
      if (!g || !r.result) continue;
      now = g.src.prices[r.result];
      const who = r.result === "home" ? g.src.home : r.result === "away" ? g.src.away : "Draw";
      title = `${who} is now ${now}¢ at ${g.src.home} v ${g.src.away}`;
    } else {
      const m = streams.find(x => x.id === r.targetId);
      if (!m || !r.side) continue;
      now = r.side === "YES" ? m.src.chance : 100 - m.src.chance;
      title = `${m.demo}: ${sideName(r.side)} is now ${now}¢ on ${m.src.title}`;
    }
    const prev = last[r.id];
    last[r.id] = now;
    if (prev === undefined) continue; // the first look only sets the baseline
    const crossed = r.dir === "above" ? prev < r.cents && now >= r.cents : prev > r.cents && now <= r.cents;
    if (crossed)
      notices.push({ key: `price:${r.id}:${snap.now}`, title, body: `You asked to hear when it goes ${r.dir} ${r.cents}¢.`, href: deepLink({ kind: r.kind, id: r.targetId }) });
  }
  return { notices, memory: { told: [...told], last } };
}

export type AlertTarget = Pick<PriceAlert, "kind" | "targetId" | "result" | "side"> & { label: string };

/** Everything a price alert can watch right now: each result of a live or upcoming Game, each side of an open Stream market. */
export function alertTargets(snap: Snapshot): AlertTarget[] {
  const out: AlertTarget[] = [];
  for (const g of gameStates(snap)) {
    if (g.src.phase === "fulltime" || g.src.phase === "resolved") continue;
    const name = `${g.src.home} v ${g.src.away}`;
    out.push({ kind: "game", targetId: g.id, result: "home", label: `${name}: ${g.src.home}` });
    out.push({ kind: "game", targetId: g.id, result: "draw", label: `${name}: Draw` });
    out.push({ kind: "game", targetId: g.id, result: "away", label: `${name}: ${g.src.away}` });
  }
  for (const m of labelledMarkets(snap)) {
    if (m.status === "closed" || m.src.outcome) continue;
    out.push({ kind: "market", targetId: m.id, side: "YES", label: `${m.demo}: ${m.src.title}: Yes` });
    out.push({ kind: "market", targetId: m.id, side: "NO", label: `${m.demo}: ${m.src.title}: No` });
  }
  return out;
}
