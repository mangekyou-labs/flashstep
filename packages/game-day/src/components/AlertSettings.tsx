"use client";

/** Alert settings, inside the account menu: settlement notices and price alerts. Off until the Trader turns them on. */
import { useState } from "react";
import type { AlertPrefs, AlertTarget } from "~/alerts/alerts";
import { fieldClass, ghostButton } from "./kit";

export type NotifyPermission = "default" | "granted" | "denied" | "unsupported";

const targetKey = (t: Pick<AlertTarget, "kind" | "targetId" | "result" | "side">) => `${t.kind}:${t.targetId}:${t.result ?? t.side}`;

export function AlertSettings(p: {
  prefs: AlertPrefs;
  /** What the Trader can watch now. A rule whose target left the list still shows, by its id. */
  targets: AlertTarget[];
  permission: NotifyPermission;
  onChange: (next: AlertPrefs) => void;
  onAllow: () => void;
}) {
  const [pick, setPick] = useState(0);
  const [dir, setDir] = useState<"above" | "below">("above");
  const [cents, setCents] = useState("50");
  const labelOf = (r: AlertPrefs["prices"][number]) => p.targets.find(t => targetKey(t) === targetKey(r))?.label ?? `${r.kind} ${r.targetId}`;
  const c = Number(cents);
  const valid = Number.isInteger(c) && c >= 1 && c <= 99 && p.targets[pick] !== undefined;
  return (
    <fieldset className="space-y-2 border-t pt-2" style={{ borderColor: "rgba(128,128,128,.3)" }}>
      <legend className="font-medium">Alerts</legend>
      <label className="flex min-h-9 items-center gap-2">
        <input type="checkbox" checked={p.prefs.settle} onChange={e => p.onChange({ ...p.prefs, settle: e.target.checked })} />
        Tell me when a position I hold settles or can be claimed
      </label>
      <ul className="space-y-1">
        {p.prefs.prices.map(r => (
          <li key={r.id} className="flex items-center justify-between gap-2">
            <span>{`${labelOf(r)} ${r.dir} ${r.cents}¢`}</span>
            <button type="button" className={`${ghostButton} !min-h-9`} aria-label={`Remove alert: ${labelOf(r)}`} onClick={() => p.onChange({ ...p.prefs, prices: p.prefs.prices.filter(x => x.id !== r.id) })}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-1">
        <select aria-label="Market" className={`${fieldClass} !w-auto max-w-full`} value={pick} onChange={e => setPick(Number(e.target.value))}>
          {p.targets.map((t, i) => (
            <option key={targetKey(t)} value={i}>
              {t.label}
            </option>
          ))}
        </select>
        <select aria-label="Direction" className={`${fieldClass} !w-auto`} value={dir} onChange={e => setDir(e.target.value as "above" | "below")}>
          <option value="above">goes above</option>
          <option value="below">goes below</option>
        </select>
        <input aria-label="Price in cents" className={`${fieldClass} !w-20`} inputMode="numeric" value={cents} onChange={e => setCents(e.target.value.replace(/\D/g, ""))} />¢
        <button
          type="button"
          className={ghostButton}
          disabled={!valid}
          onClick={() => {
            const t = p.targets[pick];
            p.onChange({ ...p.prefs, prices: [...p.prefs.prices, { id: `${Date.now().toString(36)}${p.prefs.prices.length}`, kind: t.kind, targetId: t.targetId, result: t.result, side: t.side, cents: c, dir }] });
          }}
        >
          Add alert
        </button>
      </div>
      {(p.prefs.settle || p.prefs.prices.length > 0) && p.permission === "default" && (
        <button type="button" className={ghostButton} onClick={p.onAllow}>
          Allow notifications on this device
        </button>
      )}
      {p.permission === "denied" && <p>Notifications are blocked in this browser. Alerts show on screen while the app is open.</p>}
      {p.permission === "granted" && <p>Alerts also arrive as notifications while the app is open in a tab.</p>}
    </fieldset>
  );
}
