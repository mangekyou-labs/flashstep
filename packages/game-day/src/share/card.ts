/**
 * What a shared link's card says, and how a card travels in a link's query string.
 * Pure. A card never carries an address ("a Trader"), never says "bet" or "odds", shows the
 * return as a percentage (dollars only if the sharer switched them on), and never shows Demo USDC as dollars.
 */
import type { Result, Side } from "~/screen-model";

export type Outcome = "won" | "lost" | "split";

type Position = { side?: Side; entry?: number; now?: number; outcome?: Outcome; usdIn?: number; showUsd?: boolean };

export type CardSpec =
  | ({ kind: "game"; home: string; away: string; result: Result; prices?: Record<Result, number> } & Position)
  | ({ kind: "market"; title: string } & Position);

export type ShareCard = { title: string; line: string; footer: string };

const RESULTS: Result[] = ["home", "draw", "away"];
const SIDES: Side[] = ["YES", "NO"];
const OUTCOMES: Outcome[] = ["won", "lost", "split"];

const pct = (entry: number, value: number) => {
  const r = Math.round((value / entry - 1) * 100);
  return `${r >= 0 ? "+" : ""}${r}%`;
};

function positionLine(subject: string, p: Position, demo: boolean): string | null {
  if (!p.side || p.entry === undefined) return null;
  let s = `A Trader's ${p.side}${subject ? ` on ${subject}` : ""}: bought at ${p.entry}¢`;
  if (p.outcome) {
    const paid = p.outcome === "won" ? 100 : p.outcome === "lost" ? 0 : 50;
    const what = p.outcome === "split" ? "split at 50¢ a share" : `${p.side} ${p.outcome}`;
    s += `. Settled, ${what}. Return ${pct(p.entry, paid)}.`;
  } else if (p.now !== undefined) s += `, now ${p.now}¢. Return ${pct(p.entry, p.now)}.`;
  else s += ".";
  if (!demo && p.showUsd && p.usdIn !== undefined) s += ` $${p.usdIn.toFixed(2)} in.`;
  if (demo) s += " Demo USDC.";
  return s;
}

export function buildCard(spec: CardSpec): ShareCard {
  if (spec.kind === "market") {
    const line =
      positionLine("", spec, true) ??
      (spec.outcome ? `Settled: ${spec.outcome === "split" ? "Split" : spec.outcome === "won" ? "YES" : "NO"}.` : spec.now !== undefined ? `${spec.now}¢ chance YES. Demo USDC.` : "Demo USDC.");
    return { title: spec.title, line, footer: "Demo" };
  }
  const name = { home: spec.home, draw: "Draw", away: spec.away } as const;
  const pick = spec.result === "draw" ? "the Draw" : `${name[spec.result]} to win`;
  const line =
    positionLine(pick, spec, false) ??
    (spec.outcome
      ? `Settled: ${spec.result === "draw" ? "Draw" : `${name[spec.result]} won`}.`
      : spec.prices
        ? `${spec.home} ${spec.prices.home}¢ · Draw ${spec.prices.draw}¢ · ${spec.away} ${spec.prices.away}¢`
        : "Settled by Polymarket");
  return { title: `${spec.home} v ${spec.away}`, line, footer: "Settled by Polymarket" };
}

export function cardToQuery(spec: CardSpec): string {
  const q = new URLSearchParams({ k: spec.kind });
  if (spec.kind === "game") {
    q.set("h", spec.home);
    q.set("a", spec.away);
    q.set("r", spec.result);
    if (spec.prices) q.set("p", RESULTS.map(r => spec.prices![r]).join(","));
  } else q.set("t", spec.title);
  if (spec.side) q.set("side", spec.side);
  if (spec.entry !== undefined) q.set("e", String(spec.entry));
  if (spec.now !== undefined) q.set("n", String(spec.now));
  if (spec.outcome) q.set("o", spec.outcome);
  if (spec.kind === "game" && spec.usdIn !== undefined) q.set("u", String(spec.usdIn));
  if (spec.kind === "game" && spec.showUsd) q.set("usd", "1");
  return q.toString();
}

const text = (v: string | null): string | null => {
  const t = (v ?? "").replace(/[<>]/g, "").replace(/\p{Cc}/gu, "").trim().slice(0, 60);
  if (!t || /^[1-9A-HJ-NP-Za-km-z]{32,}$/.test(t)) return null; // a name is never an address
  return t;
};
const cents = (v: string | null): number | undefined => {
  if (v === null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : Number.NaN;
};

/** Parses a card from a link. Anything malformed gives null, never a half-built card. */
export function cardFromQuery(q: URLSearchParams): CardSpec | null {
  const side = q.get("side") as Side | null;
  const outcome = q.get("o") as Outcome | null;
  const entry = cents(q.get("e"));
  const now = cents(q.get("n"));
  if ((side && !SIDES.includes(side)) || (outcome && !OUTCOMES.includes(outcome)) || Number.isNaN(entry) || Number.isNaN(now)) return null;
  const pos: Position = {};
  if (side) pos.side = side;
  if (entry !== undefined) pos.entry = entry;
  if (now !== undefined) pos.now = now;
  if (outcome) pos.outcome = outcome;
  const kind = q.get("k");
  if (kind === "market") {
    const title = text(q.get("t"));
    return title ? { kind, title, ...pos } : null;
  }
  if (kind !== "game") return null;
  const home = text(q.get("h"));
  const away = text(q.get("a"));
  const result = q.get("r") as Result | null;
  if (!home || !away || !result || !RESULTS.includes(result)) return null;
  const spec: CardSpec = { kind, home, away, result, ...pos };
  const p = q.get("p");
  if (p) {
    const [h, d, a] = p.split(",").map(Number);
    if ([h, d, a].some(v => !Number.isFinite(v) || v < 0 || v > 100)) return null;
    spec.prices = { home: h, draw: d, away: a };
  }
  const u = q.get("u");
  if (u !== null && Number.isFinite(Number(u)) && Number(u) >= 0) spec.usdIn = Number(u);
  if (q.get("usd") === "1") spec.showUsd = true;
  return spec;
}
