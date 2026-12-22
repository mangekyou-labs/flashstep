/** Formatting owned by the screen model. ADR 0007: prices in cents, amounts in $. */

export type Tone = "good" | "bad" | "flat";

/** Full precision on money. Sign only when asked, and never on zero. */
export function usd(v: number | null | undefined, signed = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "--";
  const a = Math.abs(v);
  if (a < 0.005) return "$0.00";
  const sign = v < 0 ? "-" : signed ? "+" : "";
  return `${sign}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A share or pair count at two decimals. Never shows something as nothing. */
export const quantity = (n: number): string => (n > 0 && n < 0.005 ? "<0.01" : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));

/** What redeeming `pairs` pays: "10.06 pairs for $10.06". */
export function pairsText(pairs: number): string {
  const count = quantity(pairs);
  return `${count} ${count === "1" ? "pair" : "pairs"} for ${pairs > 0 && pairs < 0.005 ? "<$0.01" : usd(pairs)}`;
}

export const cents = (c: number): string => `${Math.round(c)}¢`;

export const tone = (v: number): Tone => (Math.abs(v) < 0.005 ? "flat" : v > 0 ? "good" : "bad");

export type Money = { text: string; tone: Tone };
export const signedMoney = (v: number): Money => ({ text: usd(v, true), tone: tone(v) });

/** One time unit scale for every countdown on the screen. */
export function untilLabel(s: number): string {
  if (s < 120) return `${Math.max(0, Math.floor(s))}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const total = Math.round(s / 60);
  return `${Math.floor(total / 60)}h ${total % 60}m`;
}

export const clockLabel = (s: number): string =>
  `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.floor(s)) % 60).padStart(2, "0")}`;

/** An address as its first and last four characters. */
export const shortKey = (k: string): string => (k.length <= 9 ? k : `${k.slice(0, 4)}…${k.slice(-4)}`);
