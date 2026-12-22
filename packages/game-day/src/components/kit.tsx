/** Presentational atoms and class tokens. No logic: tones arrive from the screen model. */
import type { ReactNode } from "react";
import type { Chip, Money, RehearsalView } from "~/screen-model";

export const hair = "border-[#1c1c1a]/15 dark:border-[#f3f4f2]/15";
export const card = `rounded-[6px] border bg-white dark:bg-[#171a18] ${hair}`;
export const num = "font-mono tabular-nums";
const focus =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1c1c1a] dark:focus-visible:outline-[#f3f4f2]";
export const inkButton = `gl-press inline-flex min-h-11 items-center justify-center rounded-[6px] bg-[#1c1c1a] px-4 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#f3f4f2] dark:text-[#171a18] ${focus}`;
export const ghostButton = `gl-press inline-flex min-h-11 items-center justify-center rounded-[6px] border bg-transparent px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40 ${hair} ${focus}`;
export const fieldClass = `min-h-11 w-full rounded-[6px] border bg-white px-3 font-mono text-sm tabular-nums dark:bg-[#171a18] ${hair} ${focus}`;
export const selectedFill = "bg-[#1c1c1a] text-white dark:bg-[#f3f4f2] dark:text-[#171a18]";

export const YES_COLOR = "#177a3c";
export const NO_COLOR = "#c0392b";
export const sideColor = (side: "YES" | "NO") => (side === "YES" ? YES_COLOR : NO_COLOR);
export const moneyColor = (m: Money) => (m.tone === "good" ? YES_COLOR : m.tone === "bad" ? NO_COLOR : undefined);

const chipTones: Record<Chip["tone"] | "demo", string> = {
  ink: "border-[#1c1c1a]/30 dark:border-[#f3f4f2]/30",
  demo: "border-[#b8860b] text-[#8a6508] dark:text-[#e6b84a]",
  warn: "border-[#c0392b] text-[#c0392b]",
  live: "border-[#2ecc71] text-[#1e8e4e] dark:text-[#2ecc71]",
  win: "border-transparent bg-[#2ecc71]/20 text-[#1e8e4e] dark:text-[#2ecc71]",
  lose: "border-transparent bg-[#e74c3c]/15 text-[#c0392b]",
};

export function Badge({ children, tone = "ink" }: { children: ReactNode; tone?: keyof typeof chipTones }) {
  return (
    <span
      className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-xs font-medium leading-none ${chipTones[tone]}`}
    >
      {children}
    </span>
  );
}

export function RehearsalNotice({ v, className = "" }: { v: RehearsalView; className?: string }) {
  return (
    <p role="note" className={`rounded-[6px] border border-[#b8860b] p-3 text-sm ${className}`}>
      <b className="block">{v.label}</b>
      {v.note}
    </p>
  );
}

export const ChipBadge = ({ chip }: { chip: Chip }) => <Badge tone={chip.tone}>{chip.label}</Badge>;

export function Spark({ data, w = 72, h = 22 }: { data: number[]; w?: number; h?: number }) {
  if (data.length < 2) return <span className="inline-block" style={{ width: w, height: h }} />;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / 100) * h}`).join(" ");
  return (
    <svg width={w} height={h} aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.7" />
    </svg>
  );
}

export function Sheet({ title, onClose, onEscape, children }: { title: string; onClose: () => void; onEscape?: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={e => e.stopPropagation()}
        onKeyDown={onEscape ? e => { if (e.key === "Escape") onEscape(); } : undefined}
        className="h-full w-full overflow-y-auto bg-white p-4 text-[#1c1c1a] shadow-xl sm:w-[28rem] dark:bg-[#171a18] dark:text-[#f3f4f2]"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className={`${ghostButton} !min-h-9`}>
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
