/**
 * What a shared link's card says, and how a card travels in a link's query string.
 * Pure. A card never carries an address ("a Trader"), never says "bet" or "odds", shows the
 * return as a percentage (dollars only if the sharer switched them on), and never shows Demo USDC as dollars.
 */
import { REHEARSAL } from "~/streams/rehearsal";
import type { Recap } from "./recap";
import type { Result, Side } from "~/screen-model";

export type Outcome = "won" | "lost" | "split" | "refund";

type Position = { side?: Side; entry?: number; now?: number; outcome?: Outcome; usdIn?: number; showUsd?: boolean; subject?: string };

export type CardSpec =
  | ({ kind: "game"; home: string; away: string; result: Result; prices?: Record<Result, number> } & Position)
  /** `rehearsal`: a synthetic Streamer's market, labelled on the card and in the post text. */
  | ({ kind: "market"; title: string; rehearsal?: true } & Position)
  | { kind: "recap"; recap: Recap };

export type ShareCard = { title: string; line: string; footer: string; rows?: string[] };

const RESULTS: Result[] = ["home", "draw", "away"];
const SIDES: Side[] = ["YES", "NO"];
const OUTCOMES: Outcome[] = ["won", "lost", "split", "refund"];

const pct = (entry: number, value: number) => {
  const r = Math.round((value / entry - 1) * 100);
  return `${r >= 0 ? "+" : ""}${r}%`;
};

function positionLine(subject: string, p: Position, demo: boolean): string | null {
  if (!p.side || p.entry === undefined) return null;
  let s = `A Trader's ${p.side}${subject ? ` on ${subject}` : ""}: bought at ${p.entry}¢`;
  if (p.outcome === "refund") s += ". Settled, refunded. Return +0%.";
  else if (p.outcome) {
    const paid = p.outcome === "won" ? 100 : p.outcome === "lost" ? 0 : 50;
    const what = p.outcome === "split" ? "split at 50¢ a share" : `${p.side} ${p.outcome}`;
    s += `. Settled, ${what}. Return ${pct(p.entry, paid)}.`;
  } else if (p.now !== undefined) s += `, now ${p.now}¢. Return ${pct(p.entry, p.now)}.`;
  else s += ".";
  if (!demo && p.showUsd && p.usdIn !== undefined) s += ` $${p.usdIn.toFixed(2)} in.`;
  if (demo) s += " Demo USDC.";
  return s;
}

const returnLabel = (value: string | null): string =>
  value === null ? "Return unavailable" : value.startsWith("-") ? `−${value.slice(1)}%` : `+${value}%`;

export function buildCard(spec: CardSpec): ShareCard {
  if (spec.kind === "recap") {
    const { date, positions, returns } = spec.recap;
    const game = returns.game === undefined ? [] : [`Games ${returnLabel(returns.game)}`];
    const demo = returns.demo === undefined ? [] : [`Demo ${returnLabel(returns.demo)}`];
    const outcomes = { won: "Won", lost: "Lost", split: "Split", refund: "Refunded" };
    return {
      title: `Game-day recap · ${date}`,
      line: ["A Trader’s net return", ...game, ...demo].join(" · "),
      footer: [game.length ? "Settled by Polymarket" : "", demo.length ? "Demo USDC" : ""].filter(Boolean).join(" · "),
      rows: positions.map(p => [p.title, p.collateral === "demo" ? "Demo" : "", outcomes[p.outcome], returnLabel(p.returnPercent)].filter(Boolean).join(" · ")),
    };
  }
  if (spec.kind === "market") {
    const line =
      positionLine("", spec, true) ??
      (spec.outcome ? `Settled: ${spec.outcome === "split" ? "Split" : spec.outcome === "won" ? "YES" : "NO"}.` : spec.now !== undefined ? `${spec.now}¢ chance YES. Demo USDC.` : "Demo USDC.");
    if (spec.rehearsal) return { title: `${REHEARSAL.label}: ${spec.title}`, line, footer: `Demo · ${REHEARSAL.note}` };
    return { title: spec.title, line, footer: "Demo" };
  }
  const name = { home: spec.home, draw: "Draw", away: spec.away } as const;
  const pick = spec.result === "draw" ? "the Draw" : `${name[spec.result]} to win`;
  const line =
    positionLine(spec.subject ?? pick, spec, false) ??
    (spec.outcome
      ? `Settled: ${spec.result === "draw" ? "Draw" : `${name[spec.result]} won`}.`
      : spec.prices
        ? `${spec.home} ${spec.prices.home}¢ · Draw ${spec.prices.draw}¢ · ${spec.away} ${spec.prices.away}¢`
        : "Settled by Polymarket");
  return { title: `${spec.home} v ${spec.away}`, line, footer: "Settled by Polymarket" };
}

export function cardToQuery(spec: CardSpec): string {
  if (spec.kind === "recap") return "";
  const q = new URLSearchParams({ k: spec.kind });
  if (spec.kind === "game") {
    q.set("h", spec.home);
    q.set("a", spec.away);
    q.set("r", spec.result);
    if (spec.prices) q.set("p", RESULTS.map(r => spec.prices![r]).join(","));
  } else {
    q.set("t", spec.title);
    if (spec.rehearsal) q.set("rehearsal", "1");
  }
  if (spec.side) q.set("side", spec.side);
  if (spec.entry !== undefined) q.set("e", String(spec.entry));
  if (spec.now !== undefined) q.set("n", String(spec.now));
  if (spec.outcome) q.set("o", spec.outcome);
  if (spec.kind === "game" && spec.subject) q.set("subject", spec.subject);
  if (spec.kind === "game" && spec.showUsd && spec.usdIn !== undefined) {
    q.set("u", String(spec.usdIn));
    q.set("usd", "1");
  }
  return q.toString();
}

const text = (v: string | null): string | null => {
  const t = (v ?? "").replace(/[<>]/g, "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  if (!t || /\b(?:[1-9A-HJ-NP-Za-km-z]{32,}|0x[a-f\d]{40})\b/i.test(t) || /\b(?:bet|odds)\b/i.test(t)) return null;
  return t.slice(0, 60);
};
const cents = (v: string | null): number | undefined => {
  if (v === null) return undefined;
  const n = Number(v);
  return v.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : Number.NaN;
};

/** Parses a card from a link. Anything malformed gives null, never a half-built card. */
export function cardFromQuery(q: URLSearchParams): Exclude<CardSpec, { kind: "recap" }> | null {
  const side = q.get("side") as Side | null;
  const outcome = q.get("o") as Outcome | null;
  const entry = cents(q.get("e"));
  const now = cents(q.get("n"));
  if ((side && !SIDES.includes(side)) || (outcome && !OUTCOMES.includes(outcome)) || Number.isNaN(entry) || Number.isNaN(now) || entry === 0 || (!!side !== (entry !== undefined))) return null;
  const pos: Position = {};
  if (side) pos.side = side;
  if (entry !== undefined) pos.entry = entry;
  if (now !== undefined) pos.now = now;
  if (outcome) pos.outcome = outcome;
  const kind = q.get("k");
  if (kind === "market") {
    const title = text(q.get("t"));
    return title && outcome !== "refund" ? { kind, title, ...(q.get("rehearsal") === "1" ? { rehearsal: true } : {}), ...pos } : null;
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
  const subject = text(q.get("subject"));
  if (side && subject) spec.subject = subject;
  const u = q.get("u");
  if (side && q.get("usd") === "1" && u && Number.isFinite(Number(u)) && Number(u) >= 0 && Number(u) < 1e12) {
    spec.usdIn = Number(u);
    spec.showUsd = true;
  }
  return spec;
}
