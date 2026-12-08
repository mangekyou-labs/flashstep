"use client";

/** The Game-day screen with the Games tab on the live Slate service. Other tabs stay empty until their tickets land. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { type Action, buildScreen, initialUi, isUiAction, reduceUi, sceneSnapshot, type Snapshot, type TabId } from "~/screen-model";
import { connectSlate, type SlatePayload } from "~/slate/client";
import { GameDayScreen } from "./GameDayScreen";

export function LiveGameDay({ url, tab }: { url: string; tab: TabId }) {
  const [slate, setSlate] = useState<{ payload: SlatePayload; offsetMs: number } | null>(null);
  const [down, setDown] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const [ui, setUi] = useState(() => initialUi({ tab: tab === "positions" ? "games" : tab }));

  useEffect(
    () =>
      connectSlate({
        url,
        onPayload: payload => {
          setDown(false);
          // Countdowns use the browser clock plus the server's offset.
          setSlate({ payload, offsetMs: payload.now * 1000 - Date.now() });
        },
        onDown: () => setDown(true),
      }),
    [url],
  );
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const snapshot: Snapshot = useMemo(() => {
    const base = sceneSnapshot("new");
    const now = Math.floor((clock + (slate?.offsetMs ?? 0)) / 1000);
    return { ...base, now, slate: slate?.payload.games ?? [], positions: [], streams: [], readings: {} };
  }, [clock, slate]);
  const view = useMemo(() => buildScreen(snapshot, ui), [snapshot, ui]);
  const dispatch = useCallback((a: Action) => {
    if (isUiAction(a)) setUi(u => reduceUi(u, a));
  }, []);

  if (!slate) return <p className="p-6">{down ? "Games are unavailable right now." : "Loading the Slate…"}</p>;
  return <GameDayScreen view={view} dispatch={dispatch} toast={null} />;
}
