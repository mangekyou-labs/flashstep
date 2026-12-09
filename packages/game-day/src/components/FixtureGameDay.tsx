"use client";

/** The Game-day screen over fixture sources: pick a scene with ?scene=live|fork|new|stale|crank-late|readonly|blocked|no-devnet. */
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type Action,
  applyIntentToFixture,
  buildScreen,
  initialUi,
  isScene,
  isUiAction,
  loadFollows,
  saveFollows,
  reduceUi,
  type Region,
  type Scene,
  sceneSnapshot,
  type TabId,
} from "~/screen-model";
import { type DeepLink, openFromLink } from "~/share/deeplink";
import { useFollowLink } from "./useFollowLink";
import { loadCheckerFromApp } from "~/check/check";
import { fixtureSamples, runCheck } from "~/check/run";
import { GameDayScreen } from "./GameDayScreen";
import { LocalForkGameDay } from "./LocalForkGameDay";
import { isShortMarketId } from "~/streams/broadcast";
import { LiveGameDay } from "./LiveGameDay";

export function FixtureGameDay({ region = "full", link = null }: { region?: Region; link?: DeepLink | null }) {
  const sp = useSearchParams();
  const raw = sp.get("scene");
  // NEXT_PUBLIC_SLATE_URL points at the Slate service; ?scene= keeps the fixtures.
  if (region === "blocked") return <Inner key="blocked" scene="blocked" tab="positions" region={region} link={null} />;
  if ((raw === "fork" || raw === "fork-local") && region !== "full") return <Inner key="readonly" scene="readonly" tab="positions" region={region} link={null} />;
  const slateUrl = process.env.NEXT_PUBLIC_SLATE_URL;
  const targetTab = sp.get("tab");
  const tab = targetTab === "games" || targetTab === "streams" ? targetTab : undefined;
  if (raw === "fork-local" && process.env.NODE_ENV === "development") return <LocalForkGameDay tab={tab ?? "streams"} />;
  const followLink = link?.kind === "team" || link?.kind === "league";
  const sharedBroadcast = !!process.env.NEXT_PUBLIC_STREAMER_URL && link?.kind === "market" && isShortMarketId(link.id);
  if ((slateUrl || sharedBroadcast) && raw === null) {
    return <LiveGameDay url={slateUrl} region={region} tab={followLink ? "games" : tab ?? (sharedBroadcast ? "streams" : "games")} link={link} />;
  }
  const scene = isScene(raw) ? raw : "live";
  return <Inner key={scene} scene={scene} tab={followLink ? "games" : tab ?? "positions"} region={region} link={link} />;
}

function Inner({ scene, tab, region, link }: { scene: Scene; tab: TabId; region: Region; link: DeepLink | null }) {
  const [base, setSnapshot] = useState(() => {
    const snapshot = sceneSnapshot(scene);
    return { ...snapshot, region: region === "readonly" && snapshot.region !== "blocked" ? region : snapshot.region };
  });
  const [localFollows, setLocalFollows] = useState<string[] | null>(null);
  const snapshot = useMemo(() => ({ ...base, follows: [...new Set([...base.follows, ...(localFollows ?? [])])] }), [base, localFollows]);
  const [ui, setUi] = useState(() => link ? openFromLink(initialUi({ tab }), link) : initialUi({ tab }));
  const [toast, setToast] = useState<string | null>(null);
  const view = useMemo(() => buildScreen(snapshot, ui), [snapshot, ui]);
  useEffect(() => setLocalFollows(loadFollows(window.localStorage)), []);
  const changeLocalFollow = useCallback((key: string, following: boolean) => {
    const current = loadFollows(window.localStorage);
    const next = following ? [...new Set([...current, key])] : current.filter(f => f !== key);
    saveFollows(window.localStorage, next);
    setLocalFollows(next);
  }, []);
  const followToast = useFollowLink(link, snapshot, localFollows !== null, changeLocalFollow);
  const dispatch = useCallback((a: Action) => {
    if (isUiAction(a)) return setUi(u => reduceUi(u, a));
    if (a.type === "check") {
      if (snapshot.streamMarketMode === "fork-preview") return;
      const report = snapshot.streams.flatMap(s => s.markets).find(m => m.id === a.marketId)?.report;
      if (!report) return;
      setUi(u => reduceUi(u, { type: "check-running", marketId: a.marketId }));
      // Fixture mode has no chain: the Samples are synthesised from each Reading's own numbers.
      void loadCheckerFromApp()
        .then(c => runCheck(c, report, fixtureSamples(report)))
        .catch(e => ({ error: String(e) }))
        .then(result => setUi(u => reduceUi(u, { type: "check-result", marketId: a.marketId, result })));
      return;
    }
    if (a.type === "toggle-follow" && localFollows?.includes(a.name)) {
      changeLocalFollow(a.name, false);
      setSnapshot(s => ({ ...s, follows: s.follows.filter(f => f !== a.name) }));
      return;
    }
    const r = applyIntentToFixture({ ...snapshot, follows: base.follows }, a);
    setSnapshot(r.snapshot);
    setToast(r.toast);
    if (r.toast) setTimeout(() => setToast(null), 2600);
  }, [snapshot, base.follows, localFollows, changeLocalFollow]);
  return <GameDayScreen view={view} dispatch={dispatch} toast={toast} shared={link} followToast={followToast} />;
}
