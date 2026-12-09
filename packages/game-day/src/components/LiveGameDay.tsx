"use client";

/** The Game-day screen with the Games tab on the live Slate service. Other tabs stay empty until their tickets land. */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type Action,
  buildScreen,
  initialUi,
  isUiAction,
  loadFollows,
  reduceUi,
  saveFollows,
  sceneSnapshot,
  type Snapshot,
  type TabId,
  type TeamEntry,
  toggleFollow,
} from "~/screen-model";
import { connectSlate, fetchTeams, type SlatePayload } from "~/slate/client";
import { GameDayScreen } from "./GameDayScreen";

export function LiveGameDay({ url, tab }: { url: string; tab: TabId }) {
  const [slate, setSlate] = useState<{ payload: SlatePayload; offsetMs: number } | null>(null);
  const [down, setDown] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const [follows, setFollows] = useState<string[]>([]);
  const [teams, setTeams] = useState<TeamEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);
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
  // Follows live on this device until there is an account. Read after mount so the server and first client render agree.
  useEffect(() => setFollows(loadFollows(window.localStorage)), []);
  useEffect(() => {
    void fetchTeams(url).then(setTeams);
  }, [url]);
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const snapshot: Snapshot = useMemo(() => {
    const base = sceneSnapshot("new");
    const now = Math.floor((clock + (slate?.offsetMs ?? 0)) / 1000);
    // No wallet runtime yet, so nobody is signed in and Jupiter has no suggestions to filter (the rail falls to the top Games).
    return { ...base, now, follows, teams, suggested: [], slate: slate?.payload.games ?? [], positions: [], streams: [], readings: {} };
  }, [clock, slate, follows, teams]);
  const view = useMemo(() => buildScreen(snapshot, ui), [snapshot, ui]);
  const dispatch = useCallback(
    (a: Action) => {
      if (isUiAction(a)) return setUi(u => reduceUi(u, a));
      if (a.type === "toggle-follow") {
        const r = toggleFollow(snapshot, a.name);
        if (r.rejected) {
          setToast("Only Teams and leagues can be Followed.");
          setTimeout(() => setToast(null), 2600);
          return;
        }
        setFollows(r.follows);
        saveFollows(window.localStorage, r.follows);
      }
    },
    [snapshot],
  );

  if (!slate) return <p className="p-6">{down ? "Games are unavailable right now." : "Loading the Slate…"}</p>;
  return <GameDayScreen view={view} dispatch={dispatch} toast={toast} />;
}
