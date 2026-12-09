"use client";

import { type ReactNode, useState } from "react";
import { buildCard } from "~/share/card";
import type { DeepLink } from "~/share/deeplink";
import { ShareCardPreview } from "./ShareSheet";
import type { Action, ScreenView, TabId } from "~/screen-model";
import { DetailPanel } from "./DetailPanel";
import { GamesTab } from "./GamesTab";
import { PositionsTab } from "./PositionsTab";
import { StreamsTab } from "./StreamsTab";
import { Badge, Sheet, card, ghostButton, hair, inkButton, moneyColor, num, selectedFill } from "./kit";

const TABS: [TabId, string][] = [
  ["positions", "Positions"],
  ["games", "Games"],
  ["streams", "Streams"],
];

/** Renders a ScreenView. Everything shown, and every action, comes from the view. */
export function GameDayScreen({ view, dispatch: dispatchOut, toast, accountSlot, positionsSlot, shared, followToast }: {
  view: ScreenView;
  dispatch: (a: Action) => void;
  toast: string | null;
  accountSlot?: ReactNode;
  positionsSlot?: ReactNode;
  shared?: DeepLink | null;
  followToast?: { message: string; undo: () => void } | null;
}) {
  const [dismissedShare, setDismissedShare] = useState(false);
  const preview = !dismissedShare && shared && "card" in shared && shared.card ? buildCard(shared.card) : undefined;
  const closePreview = () => setDismissedShare(true);
  /** How things settle is a public page, so every mode opens it the same way. */
  const dispatch = (a: Action) => {
    if (a.type === "about") return window.location.assign("/settle");
    if (a.type === "close-detail" || a.type === "open-game" || a.type === "open-market") closePreview();
    dispatchOut(a);
  };
  if (view.kind === "blocked")
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center gap-2 p-6 text-center">
        <h1 className="text-xl font-semibold">{view.title}</h1>
        <p className="max-w-sm text-sm">{view.body}</p>
      </div>
    );
  const h = view.header;
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-30 border-b bg-[#f7f7f5] px-3 py-2 dark:bg-[#1e221f]" style={{ borderColor: "rgba(128,128,128,.3)" }}>
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            {h.signedIn ? (
              <>
                <p className={`${num} font-semibold`}>
                  {h.games.value} <span className="text-xs font-normal">{h.games.label}</span>{" "}
                  <span style={{ color: moneyColor(h.games.pl) }}>{h.games.pl.text}</span>
                </p>
                {h.streams && <p className={`${num} text-xs`}>
                  {h.streams.value} {h.streams.label} <Badge tone="demo">{h.streams.tag}</Badge>{" "}
                  <span style={{ color: moneyColor(h.streams.pl) }}>{h.streams.pl.text}</span>
                </p>}
              </>
            ) : (
              <p className="font-semibold">{h.title}</p>
            )}
          </div>
          {h.signedIn ? (
            <p className={`${ghostButton} !min-h-10 text-left ${num} text-xs leading-tight`}>
              {`USDC ${h.balances.usdc}`}
              {h.balances.demo !== null && <><br />Demo {h.balances.demo}</>}
            </p>
          ) : (
            <button type="button" className={`${inkButton} !min-h-10`} onClick={() => dispatch({ type: "sign-in" })}>
              Sign in
            </button>
          )}
        </div>
      </header>
      <div className="mx-auto w-full max-w-xl space-y-1 px-3 pt-2">
        {accountSlot}
        {view.banners.map(b => (
          <div key={b} role="status" className={`${card} border-[#c0392b] px-3 py-2 text-sm`}>
            {b}
          </div>
        ))}
        {view.followNudge && (
          <div role="status" className={`${card} flex items-center justify-between gap-2 px-3 py-1 text-sm`}>
            <span>{view.followNudge}</span>
            <button type="button" className="min-h-11 shrink-0 px-2 underline underline-offset-2" onClick={() => dispatch({ type: "dismiss-nudge" })}>
              Dismiss
            </button>
          </div>
        )}
      </div>
      <nav aria-label="Screens" className="mx-auto mt-2 grid w-full max-w-xl grid-cols-3 gap-1 px-3">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={view.tab === k} onClick={() => dispatch({ type: "tab", tab: k })} className={`gl-press min-h-11 rounded-[6px] border text-sm font-medium ${hair} ${view.tab === k ? selectedFill : ""}`}>
            {label}
          </button>
        ))}
      </nav>
      {view.tab === "positions" && <PositionsTab v={view.positions} discover={view.discover} dispatch={dispatch} recap={positionsSlot} />}
      {view.tab === "games" && <GamesTab v={view.games} discover={view.discover} dispatch={dispatch} />}
      {view.tab === "streams" && <StreamsTab v={view.streams} dispatch={dispatch} />}
      {view.detail && <DetailPanel key={view.detail.id} d={view.detail} dispatch={dispatch} preview={shared && "id" in shared && view.detail.kind === shared.kind && view.detail.id === shared.id ? preview : undefined} />}
      {!view.detail && preview && (
        <Sheet title={preview.title} onClose={closePreview}>
          <ShareCardPreview preview={preview} label="Shared card" />
          {shared?.kind !== "recap" && <p className="text-sm">This market is unavailable on the current Slate.</p>}
        </Sheet>
      )}
      {(toast || followToast) && (
        <div role="status" className="fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded-[6px] bg-[#1c1c1a] px-3 py-2 text-sm text-white shadow-lg dark:bg-[#f3f4f2] dark:text-[#171a18]">
          {toast ?? followToast?.message}
          {!toast && followToast && <button type="button" className="ml-2 min-h-11 px-2 underline underline-offset-2" onClick={followToast.undo}>Undo</button>}
        </div>
      )}
    </div>
  );
}
