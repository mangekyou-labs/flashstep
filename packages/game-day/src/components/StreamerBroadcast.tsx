"use client";

import { isSyntheticId } from "@flashstep/predict-client";
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { broadcastUrl, marketChatLine, shortMarketUrl } from "~/streams/broadcast";
import { useBroadcast } from "~/streams/useBroadcast";
import { BroadcastCards } from "./BroadcastCards";
import { ghostButton } from "./kit";

export function StreamerBroadcast({ streamId, overlay = false }: { streamId: string; overlay?: boolean }) {
  const { stream, markets } = useBroadcast(`/broadcast/${encodeURIComponent(streamId)}`);
  const [origin, setOrigin] = useState("");
  const [qr, setQr] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const visible = useMemo(() => {
    const settled = markets.filter(m => m.outcome).sort((a, b) => b.closesAt - a.closesAt);
    const upDown = settled.find(m => m.windowMin);
    const pairCutoff = settled.find(m => !m.windowMin)?.closesAt;
    return [
      ...markets.filter(m => !m.outcome),
      ...settled.filter(m => m === upDown || (!m.windowMin && m.closesAt === pairCutoff)),
    ];
  }, [markets]);
  const ids = visible.map(m => m.id).join(",");
  useEffect(() => {
    if (!origin || !ids) return;
    let active = true;
    void Promise.all(ids.split(",").map(async id => [id, await QRCode.toDataURL(shortMarketUrl(origin, id), { margin: 2, errorCorrectionLevel: "M" })]))
      .then(entries => { if (active) setQr(Object.fromEntries(entries)); })
      .catch(() => {});
    return () => { active = false; };
  }, [ids, origin]);

  const copy = async (text: string, success: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(success);
    } catch {
      setNotice("Clipboard unavailable. Select and copy the link.");
    }
  };

  // The id says so before the service answers, or when it is down.
  const synthetic = isSyntheticId(streamId) || stream?.synthetic === true;
  if (overlay) return (
    <main className="mx-auto w-full max-w-lg p-2" aria-label={synthetic ? "Rehearsal markets" : "Live Stream markets"}>
      {origin && <BroadcastCards origin={origin} markets={visible} qr={qr} synthetic={synthetic} />}
    </main>
  );

  const url = origin ? broadcastUrl(origin, streamId) : "";
  return (
    <div className="space-y-2 border-t border-current/20 pt-3">
      <label htmlFor={`broadcast-${streamId}`} className="block text-sm font-semibold">OBS browser source URL</label>
      <div className="flex flex-wrap items-center gap-2">
        <input id={`broadcast-${streamId}`} className="min-w-0 flex-1 rounded border border-current/25 px-2 py-2 text-xs" value={url} readOnly />
        <button className={ghostButton} type="button" disabled={!url} onClick={() => void copy(url, "Overlay URL copied.")}>Copy URL</button>
      </div>
      {origin && <BroadcastCards origin={origin} markets={visible} qr={qr} onCopy={market => void copy(marketChatLine(market, origin), "Copied for chat.")} />}
      {notice && <p className="text-sm" role="status">{notice}</p>}
    </div>
  );
}
