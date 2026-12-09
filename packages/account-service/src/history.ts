import { readFile } from "node:fs/promises";
import { base58 } from "./siws.ts";

const DAY = 86_400_000;
const CUTOFF = 6 * 3_600_000;
const OUTCOMES = ["won", "lost", "split", "refund"] as const;
type Outcome = typeof OUTCOMES[number];
type Collateral = "game" | "demo";
type Event = { id: string; wallet: string; collateral: Collateral };
type Position = Event & { title: string; outcome: Outcome; settledAt: number; cost: number; payout: number };
type Fill = Event & { filledAt: number; turnover: number };
export type History = { from: number; through: number; positions: Position[]; fills: Fill[] };
type RecapPosition = Pick<Position, "title" | "collateral" | "outcome"> & { returnPercent: string | null };
export type Recap = { date: string; positions: RecapPosition[]; returns: Partial<Record<Collateral, string | null>> };
export type RecapResult = { status: "ready"; recap: Recap } | { status: "unavailable" | "empty"; date: string };

const integer = (number: unknown): number is number => typeof number === "number" && Number.isSafeInteger(number) && number >= 0;
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid history object");
  return value as Record<string, unknown>;
};

function event(value: Record<string, unknown>): Event {
  const { id, wallet, collateral } = value;
  if (typeof id !== "string" || !/^[\w:.-]{1,180}$/.test(id) ||
      typeof wallet !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet) || base58.decode(wallet).length !== 32 ||
      (collateral !== "game" && collateral !== "demo")) throw new Error("Invalid history event");
  return { id, wallet, collateral };
}

function dedupe<T extends { id: string; collateral: Collateral }>(rows: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.collateral}:${row.id}`;
    const prior = byId.get(key);
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) throw new Error("Conflicting history event");
    byId.set(key, row);
  }
  return [...byId.values()];
}

/** The file comes from an operator-controlled index of confirmed fills and authoritative settlements. */
export function historyFile(path: string) {
  return async (): Promise<History> => {
    const { from, through, positions, fills } = object(JSON.parse(await readFile(path, "utf8")));
    if (!integer(from) || !integer(through) || through <= from || !Array.isArray(positions) || !Array.isArray(fills)) {
      throw new Error("Invalid history coverage");
    }
    const inCoverage = (at: unknown): at is number => integer(at) && from <= at && at < through;
    return {
      from, through,
      positions: dedupe(positions.map(value => {
        const row = object(value);
        const { title, outcome, settledAt, cost, payout } = row;
        if (typeof title !== "string" || !inCoverage(settledAt) || !integer(cost) || !integer(payout) ||
            !OUTCOMES.includes(outcome as Outcome) || (outcome === "refund" && cost !== payout) ||
            (outcome === "lost" && payout !== 0)) throw new Error("Invalid settled position");
        return { ...event(row), title, settledAt, cost, payout, outcome: outcome as Outcome };
      })),
      fills: dedupe(fills.map(value => {
        const row = object(value);
        const { filledAt, turnover } = row;
        if (!inCoverage(filledAt) || !integer(turnover) || turnover === 0) throw new Error("Invalid fill");
        return { ...event(row), filledAt, turnover };
      })),
    };
  };
}

function cleanTitle(title: string): string {
  const safe = title.replace(/[<>$\p{Cc}\p{Cf}]/gu, "").trim();
  if (!safe || /(?:[1-9A-HJ-NP-Za-km-z]{32,}|0x[a-f\d]{40})|\b(?:bets?|odds)\b/i.test(safe)) {
    return "Settled market";
  }
  return Array.from(safe).slice(0, 80).join("");
}

function percent(cost: bigint, payout: bigint): string | null {
  if (cost === 0n) return null;
  const difference = payout - cost;
  const magnitude = difference < 0n ? -difference : difference;
  const rounded = (magnitude * 200n + cost) / (2n * cost);
  return (difference < 0n ? -rounded : rounded).toString();
}

export function recapFor(history: History | null, wallet: string, now: number): RecapResult {
  const end = Math.floor((now - CUTOFF) / DAY) * DAY + CUTOFF;
  const start = end - DAY;
  const date = new Date(start).toISOString().slice(0, 10);
  if (!history || history.from > start || history.through < end || history.through > now) return { status: "unavailable", date };
  const positions = dedupe(history.positions)
    .filter(p => p.wallet === wallet && p.settledAt >= start && p.settledAt < end)
    .sort((a, b) => a.settledAt - b.settledAt || a.id.localeCompare(b.id));
  if (!positions.length) return { status: "empty", date };
  const totals = new Map<Collateral, { cost: bigint; payout: bigint }>();
  const rows = positions.map(p => {
    const cost = BigInt(p.cost);
    const payout = BigInt(p.payout);
    const total = totals.get(p.collateral) ?? { cost: 0n, payout: 0n };
    totals.set(p.collateral, { cost: total.cost + cost, payout: total.payout + payout });
    return { title: cleanTitle(p.title), collateral: p.collateral, outcome: p.outcome, returnPercent: percent(cost, payout) };
  });
  const returns = Object.fromEntries([...totals].map(([kind, { cost, payout }]) => [kind, percent(cost, payout)]));
  return { status: "ready", recap: { date, positions: rows, returns } };
}

export function attributedVolume(history: History | null, touches: ReadonlyMap<string, number>, now: number) {
  if (!history || history.through > now || [...touches.values()].some(at => at < history.from)) return null;
  const totals = { game: 0n, demo: 0n };
  for (const fill of dedupe(history.fills)) {
    const touch = touches.get(fill.wallet);
    if (touch !== undefined && fill.filledAt >= touch && fill.filledAt < history.through) {
      totals[fill.collateral] += BigInt(fill.turnover);
    }
  }
  const usdc = (amount: bigint) => {
    const whole = amount / 1_000_000n;
    const fraction = (amount % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
    return fraction ? `${whole}.${fraction}` : whole.toString();
  };
  return { game: usdc(totals.game), demo: usdc(totals.demo), through: history.through };
}
