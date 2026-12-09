"use client";

/** The Game-day screen over fixture sources: pick a scene with ?scene=live|fork|new|stale|crank-late|readonly|blocked|no-devnet. */
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import {
  type Action,
  applyIntentToFixture,
  buildScreen,
  initialUi,
  isScene,
  isUiAction,
  reduceUi,
  type Region,
  type Scene,
  sceneSnapshot,
  type TabId,
} from "~/screen-model";
import { loadCheckerFromApp } from "~/check/check";
import { fixtureSamples, runCheck } from "~/check/run";
import { GameDayScreen } from "./GameDayScreen";
import { LiveGameDay } from "./LiveGameDay";

export function FixtureGameDay({ region = "full" }: { region?: Region }) {
  const sp = useSearchParams();
  const raw = sp.get("scene");
  // NEXT_PUBLIC_SLATE_URL points at the Slate service; ?scene= keeps the fixtures.
  if (region === "blocked") return <Inner key="blocked" scene="blocked" tab="positions" />;
  if (raw === "fork" && region !== "full") return <Inner key="readonly" scene="readonly" tab="positions" />;
  const slateUrl = process.env.NEXT_PUBLIC_SLATE_URL;
  if (slateUrl && raw === null) return <LiveGameDay url={slateUrl} region={region} tab={(["games", "streams"].includes(sp.get("tab") ?? "") ? sp.get("tab") : "games") as TabId} />;
  const scene = isScene(raw) ? raw : "live";
  const tab = (["games", "streams"].includes(sp.get("tab") ?? "") ? sp.get("tab") : "positions") as TabId;
  return <Inner key={scene} scene={scene} tab={tab} />;
}

function Inner({ scene, tab }: { scene: Scene; tab: TabId }) {
  const [snapshot, setSnapshot] = useState(() => sceneSnapshot(scene));
  const [ui, setUi] = useState(() => initialUi({ tab }));
  const [toast, setToast] = useState<string | null>(null);
  const view = useMemo(() => buildScreen(snapshot, ui), [snapshot, ui]);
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
    const r = applyIntentToFixture(snapshot, a);
    setSnapshot(r.snapshot);
    setToast(r.toast);
    if (r.toast) setTimeout(() => setToast(null), 2600);
  }, [snapshot]);
  return <GameDayScreen view={view} dispatch={dispatch} toast={toast} />;
}
