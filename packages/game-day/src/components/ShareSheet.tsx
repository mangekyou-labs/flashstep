"use client";

import { useEffect, useRef, useState } from "react";
import { buildCard, type ShareCard } from "~/share/card";
import { shareTargets, shareUrl, type ShareKind } from "~/share/links";
import type { ShareOption } from "~/share/options";
import { card, fieldClass, ghostButton, inkButton } from "./kit";

export function ShareCardPreview({ preview, label }: { preview: ShareCard; label: string }) {
  return (
    <section aria-label={label} className={`${card} mb-3 space-y-1 break-words p-3 text-sm`}>
      <p className="font-semibold">{preview.title}</p>
      <p>{preview.line}</p>
      {preview.rows && (
        <ul className="divide-y">
          {preview.rows.map((row, index) => <li key={index} className="py-1">{row}</li>)}
        </ul>
      )}
      <p className="text-xs">{preview.footer}</p>
    </section>
  );
}

export function ShareSheet({ kind, id, options }: { kind: ShareKind; id: string; options: ShareOption[] }) {
  const [selected, setSelected] = useState(0);
  const [showUsd, setShowUsd] = useState(false);
  const [status, setStatus] = useState("");
  const [manualCopy, setManualCopy] = useState(false);
  const linkField = useRef<HTMLInputElement>(null);
  const firstControl = useRef<HTMLButtonElement>(null);
  const option = options[selected] ?? options[0];
  const spec = { ...option.spec, showUsd };
  const preview = buildCard(spec);
  const url = shareUrl(window.location.origin, kind, id, spec);
  const targets = shareTargets(url, preview.title);
  const canShare = typeof navigator.share === "function";

  useEffect(() => firstControl.current?.focus(), []);
  useEffect(() => {
    if (!manualCopy) return;
    linkField.current?.focus();
    linkField.current?.select();
  }, [manualCopy]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setManualCopy(false);
      setStatus("Link copied");
    } catch {
      setManualCopy(true);
      setStatus("Select and copy the link below.");
    }
  }

  async function nativeShare() {
    try {
      await navigator.share({ title: preview.title, url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setStatus("Couldn't open sharing. Copy the link to share it.");
    }
  }

  return (
    <>
      {options.length > 1 && (
        <label className="mb-3 block space-y-1 text-sm">
          <span>What to share</span>
          <select className={fieldClass} value={selected} onChange={e => { setSelected(Number(e.target.value)); setShowUsd(false); }}>
            {options.map(({ label }, index) => <option key={index} value={index}>{label}</option>)}
          </select>
        </label>
      )}
      <ShareCardPreview preview={preview} label="Link preview" />
      {spec.kind === "game" && spec.usdIn !== undefined && (
        <label className="mb-2 flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={showUsd} onChange={e => setShowUsd(e.target.checked)} /> Show dollar amounts
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button ref={firstControl} type="button" className={inkButton} onClick={() => void copy()}>Copy link</button>
        <a className={ghostButton} href={targets.x} target="_blank" rel="noreferrer">Post on X</a>
        <a className={ghostButton} href={targets.telegram} target="_blank" rel="noreferrer">Telegram</a>
        {canShare && <button type="button" className={ghostButton} onClick={() => void nativeShare()}>More…</button>}
      </div>
      {status && <p role="status" className="mt-2 text-sm">{status}</p>}
      {manualCopy && <input className={`${fieldClass} mt-2`} aria-label="Share link" readOnly value={url} ref={linkField} onFocus={e => e.target.select()} />}
    </>
  );
}
