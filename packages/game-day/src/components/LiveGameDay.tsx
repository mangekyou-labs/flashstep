"use client";

/**
 * The Game-day screen with the Games tab on the live Slate service, plus sign-in and the first-trade path.
 * Sign-in is asked only at the first trade, faucet or claim (`routeIntent`).
 */
import { address } from "@solana/kit";
import { claimFaucet, collateralMintFromEnv, koraStreamSponsor, SPONSOR_UNAVAILABLE } from "@flashstep/predict-client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FAUCET_FAILED, getDemoUsdc } from "~/auth/faucet";
import { type Sheet, routeIntent } from "~/auth/sheets";
import { fetchSolUsd, getUsdcPlan, runSwap, type SwapPlan, topUpPlan } from "~/auth/swap";
import {
  type Action,
  buildScreen,
  initialUi,
  isUiAction,
  marketStatus,
  loadFollows,
  reduceUi,
  saveFollows,
  sceneSnapshot,
  type Region,
  type Snapshot,
  type ReportSource,
  type TabId,
  type TeamEntry,
  toggleFollow,
  tradeOutdated,
  type TradeState,
} from "~/screen-model";
import { fetchGamePositions, GameOrderError, runGameClaim, runGameOrder } from "~/games/orders";
import { checkLiveReport, readLiveReport } from "~/check/chain";
import { loadCheckerFromApp } from "~/check/check";
import { withLivePositions } from "~/games/live-positions";
import { jsonRpc, readMarketResults } from "~/games/market-result";
import { planGameClaims, planGameTrade } from "~/games/plan";
import { type JupPosition, positionsFromJupiter } from "~/games/positions";
import { chainTargets } from "~/slate/chain-rpc";
import { connectSlate, fetchSuggested, fetchTeams, type SlatePayload } from "~/slate/client";
import { createConsoleClient, type StreamCatalog } from "~/streams/console-client";
import { isShortMarketId } from "~/streams/broadcast";
import { unlistedHeldMarkets, withRestored } from "~/streams/restored";
import { useBroadcast } from "~/streams/useBroadcast";
import { useRestoredMarkets } from "~/streams/useRestoredMarkets";
import { attachSharedMarket, projectLiveStreams, reportTopUp } from "~/streams/live";
import { livePredict, readPredictHoldings, withPredictHoldings } from "~/streams/predict-live";
import type { OpenTarget } from "~/alerts/alerts";
import { type DeepLink, openFromLink } from "~/share/deeplink";
import { inAppBrowser } from "~/share/links";
import { useFollowLink } from "./useFollowLink";
import { AlertSettings } from "./AlertSettings";
import { useAlerts } from "./useAlerts";
import { DepositSheet, FirstTradeSheetView, SignInSheet } from "./AuthSheets";
import { GameDayRecap } from "./GameDayRecap";
import { GameDayScreen } from "./GameDayScreen";
import { type PrivyApi, usePrivyApi } from "./privy-context";
import { ghostButton } from "./kit";
import { useLiveChain } from "./useLiveChain";
import { useAccount } from "./useAccount";

const PrivyRoot = dynamic(() => import("./PrivyBridge"), { ssr: false });

const env = {
  accountUrl: process.env.NEXT_PUBLIC_ACCOUNT_URL,
  mainnetRpc: process.env.NEXT_PUBLIC_MAINNET_RPC,
  devnetRpc: process.env.NEXT_PUBLIC_DEVNET_RPC,
  demoMint: process.env.NEXT_PUBLIC_DEMO_MINT,
};
const chainEnv = {
  mainnetRpc: env.mainnetRpc,
  mainnetWs: process.env.NEXT_PUBLIC_MAINNET_WS,
  predictProgram: process.env.NEXT_PUBLIC_PREDICT_PROGRAM,
  predictRpc: env.devnetRpc,
  predictWs: process.env.NEXT_PUBLIC_PREDICT_WS ?? process.env.NEXT_PUBLIC_DEVNET_WS,
  readingsProgram: process.env.NEXT_PUBLIC_READINGS_PROGRAM,
  readingsRpc: process.env.NEXT_PUBLIC_READINGS_RPC ?? env.mainnetRpc,
  readingsWs: process.env.NEXT_PUBLIC_READINGS_WS ?? process.env.NEXT_PUBLIC_DEVNET_WS,
  crankKeys: process.env.NEXT_PUBLIC_CRANK_KEYS?.split(",").map(key => key.trim()).filter(Boolean),
};
const STREAMER_URL = process.env.NEXT_PUBLIC_STREAMER_URL;
const streamService = STREAMER_URL ? createConsoleClient(STREAMER_URL) : null;
const TRUSTED_STREAM_RPC = process.env.NEXT_PUBLIC_STREAM_TRUSTED_DEVNET_RPC;
const KORA_RPC = process.env.NEXT_PUBLIC_KORA_RPC?.trim();
// Live Predict stays off unless NEXT_PUBLIC_DEMO_MINT is a valid address.
const demoMint = (() => { try { return collateralMintFromEnv(env.demoMint); } catch { return null; } })();
const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

export function LiveGameDay(props: { url?: string; tab: TabId; region?: Region; link: DeepLink | null }) {
  // Privy loads only when configured, so the rest works without an app id.
  return PRIVY_APP_ID ? (
    <PrivyRoot appId={PRIVY_APP_ID}>
      <Live {...props} />
    </PrivyRoot>
  ) : (
    <Live {...props} />
  );
}

function Live({ url, tab, region = "full", link }: { url?: string; tab: TabId; region?: Region; link: DeepLink | null }) {
  const privy: PrivyApi | null = usePrivyApi();
  const account = useAccount(env, privy);
  // The Kora gateway sponsors only signed-in users, so the sponsor asks Privy for the identity token on each call.
  const predict = useMemo(
    () => env.devnetRpc && TRUSTED_STREAM_RPC && demoMint && KORA_RPC
      ? livePredict(env.devnetRpc, TRUSTED_STREAM_RPC, koraStreamSponsor(KORA_RPC, fetch, async () => (await privy?.getIdentityToken()) ?? null), demoMint) : null,
    [privy],
  );
  const { me, client } = account;

  const [streamCatalog, setStreamCatalog] = useState<StreamCatalog>({ streams: [], syntheticMarkets: [] });
  const [parentHost, setParentHost] = useState("");
  const [slate, setSlate] = useState<{ payload: SlatePayload; offsetMs: number } | null>(null);
  const [down, setDown] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const [localFollows, setLocalFollows] = useState<string[] | null>(null);
  const [teams, setTeams] = useState<TeamEntry[]>([]);
  const [suggested, setSuggested] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [solUsd, setSolUsd] = useState<number | null>(null);
  const [rawPositions, setRawPositions] = useState<{ wallet: string; positions: JupPosition[] }>();
  const [ui, setUi] = useState(() => {
    const first = initialUi({ tab: tab === "positions" ? "games" : tab });
    return link ? openFromLink(first, link) : first;
  });

  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);
  const tradeRunning = useRef(false);

  // Follows live on this device until there is an account. Read after mount so the server and first client render agree.
  useEffect(() => setLocalFollows(loadFollows(window.localStorage)), []);
  useEffect(() => {
    if (url) void fetchTeams(url).then(setTeams);
  }, [url]);
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    setParentHost(window.location.hostname);
    if (!streamService) return;
    const service = streamService;
    let active = true;
    const refresh = () => void service.catalog().then(catalog => {
      if (active) setStreamCatalog(catalog);
    }).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  // Jupiter suggests Games per wallet; the Slate service keeps them to the Slate.
  const wallet = me?.wallet;
  const activeWallet = useRef(wallet);
  activeWallet.current = wallet;
  const [streamHoldings, setStreamHoldings] = useState<{ wallet: string; balances: Map<string, number> }>();
  const streamHoldingsRevision = useRef(0);
  const refreshStreamHoldings = useCallback(async () => {
    if (!wallet || !env.devnetRpc) return;
    const revision = ++streamHoldingsRevision.current;
    try {
      const balances = await readPredictHoldings(env.devnetRpc, wallet);
      if (activeWallet.current === wallet && streamHoldingsRevision.current === revision) setStreamHoldings({ wallet, balances });
    } catch {
      // A temporary RPC failure leaves the last confirmed balances on screen.
    }
  }, [wallet]);
  useEffect(() => {
    if (!wallet) return;
    void refreshStreamHoldings();
    const timer = setInterval(refreshStreamHoldings, 8_000);
    return () => clearInterval(timer);
  }, [wallet, refreshStreamHoldings]);
  const targets = useMemo(() => chainTargets({ ...chainEnv, wallet }), [wallet]);
  const chain = useLiveChain(wallet, targets);
  const { marketResults, setMarketResults, resultRevision, receive, onReady, startFallback } = chain;
  useEffect(() => {
    if (!url || !wallet) return setSuggested([]);
    void fetchSuggested(url, wallet).then(setSuggested);
  }, [url, wallet]);
  useEffect(() => {
    if (sheet === "deposit" && wallet && env.accountUrl) void fetchSolUsd({ base: env.accountUrl, taker: wallet }).then(setSolUsd);
  }, [sheet, wallet]);

  const positionRequest = useRef<{ wallet: string; url: string; revision: number } | null>(null);
  const refreshPositions = useCallback(async () => {
    const scope = positionRequest.current;
    if (!scope || scope.wallet !== wallet || scope.url !== url) return;
    const revision = ++scope.revision;
    const r = await fetchGamePositions(url, scope.wallet);
    if (r && positionRequest.current === scope && scope.revision === revision) {
      setRawPositions({ wallet: scope.wallet, positions: r as JupPosition[] });
    }
  }, [url, wallet]);
  useEffect(() => {
    positionRequest.current = wallet && url ? { wallet, url, revision: 0 } : null;
    void refreshPositions();
    return () => { positionRequest.current = null; };
  }, [url, wallet, refreshPositions]);
  const mapped = useMemo(() => positionsFromJupiter(
    withLivePositions(rawPositions?.wallet === wallet ? rawPositions?.positions ?? [] : [], chain.positions, chain.positionSnapshotSlot),
    (slate?.payload.games ?? []) as never,
  ), [rawPositions, wallet, chain.positions, chain.positionSnapshotSlot, slate]);
  // Games the Trader holds stay on the live poll, so a held Game never ages out of the Slate. Every held event id goes,
  // so a Game from an earlier day, or one we don't list yet, is carried until claimed (the service drops non-football).
  const linkedGame = link?.kind === "game" ? [link.id] : [];
  const heldKey = [...new Set([...linkedGame, ...mapped.gameIds, ...mapped.eventIds])].join(",");

  // Claimable flips on Jupiter's onchain MarketResult, read from our own RPC: not on `/positions`.
  const waitingKey = mapped.positions.filter(p => !p.claimed && p.marketIdHash && !marketResults[p.marketIdHash]).map(p => p.marketIdHash).join(",");
  useEffect(() => {
    if (!env.mainnetRpc || !waitingKey) return;
    const rpc = jsonRpc(env.mainnetRpc);
    const hashes = waitingKey.split(",");
    let active = true;
    void readMarketResults(hashes, rpc)
      .then(found => {
        if (active && Object.keys(found).length > 0) setMarketResults(prev => ({ ...found, ...prev }));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [waitingKey, resultRevision, setMarketResults]);

  useEffect(
    () => url ?
      connectSlate({
        url,
        onPayload: payload => {
          setDown(false);
          // Countdowns use the browser clock plus the server's offset.
          setSlate({ payload, offsetMs: payload.now * 1000 - Date.now() });
        },
        onDown: () => setDown(true),
        wallet,
        onChain: receive,
        onChainReady: onReady,
        startChainFallback: targets.length ? startFallback : undefined,
        held: heldKey ? heldKey.split(",") : undefined,
      }) : undefined,
    [url, heldKey, wallet, receive, onReady, startFallback, targets],
  );
  const follows = useMemo(() => [...new Set([...(me?.follows ?? []), ...(localFollows ?? [])])], [me, localFollows]);

  const now = Math.floor((clock + (slate?.offsetMs ?? 0)) / 1000);
  const unlistedHeld = useMemo(() => streamHoldings && streamHoldings.wallet === wallet
    ? unlistedHeldMarkets(streamCatalog.streams, streamCatalog.syntheticMarkets, chain.markets, streamHoldings.balances) : [],
    [streamCatalog, chain.markets, streamHoldings, wallet]);
  const restored = useRestoredMarkets(streamService, unlistedHeld, wallet);
  const { streams: projected, readings } = useMemo(() => projectLiveStreams(
    withRestored(streamCatalog.streams, restored), chain.markets, chain.readings, now, parentHost, streamCatalog.syntheticMarkets,
  ), [streamCatalog, restored, chain.markets, chain.readings, now, parentHost]);
  const marketLinkId = link?.kind === "market" && isShortMarketId(link.id) ? link.id : undefined;
  const sharedBroadcast = useBroadcast(marketLinkId ? `/market/${marketLinkId}` : null);
  const sharedMarket = sharedBroadcast.markets[0];
  const listedStreams = useMemo(() => sharedBroadcast.stream && sharedMarket
    ? attachSharedMarket(projected, sharedBroadcast.stream, sharedMarket, parentHost) : projected,
    [projected, sharedBroadcast.stream, sharedMarket, parentHost]);
  const [sharedReport, setSharedReport] = useState<{ id: string; report: ReportSource }>();
  const sharedSource = listedStreams.flatMap(stream => stream.markets).find(m => m.id === sharedMarket?.account);
  const sharedPinsKey = sharedSource?.readingPins ? JSON.stringify(sharedSource.readingPins) : "";
  useEffect(() => {
    if (!sharedSource?.outcome || sharedSource.report || !sharedPinsKey || !chainEnv.readingsProgram || !chainEnv.readingsRpc) return;
    let active = true;
    void readLiveReport(address(chainEnv.readingsProgram), sharedSource, chainEnv.readingsRpc).then(report => {
      if (active) setSharedReport({ id: sharedSource.id, report });
    }).catch(() => {});
    return () => { active = false; };
  }, [sharedSource?.id, sharedSource?.outcome, !!sharedSource?.report, sharedPinsKey]);
  const reportedStreams = useMemo(() => sharedReport
    ? listedStreams.map(stream => ({ ...stream, markets: stream.markets.map(m => m.id === sharedReport.id && !m.report
      ? { ...m, report: { ...sharedReport.report, topUp: reportTopUp(sharedMarket?.topUp) } } : m) })) : listedStreams, [listedStreams, sharedReport, sharedMarket]);
  const streams = useMemo(() => streamHoldings && streamHoldings.wallet === wallet
    ? withPredictHoldings(reportedStreams, streamHoldings.balances) : reportedStreams, [reportedStreams, streamHoldings, wallet]);
  const resolvedUi = useMemo(() => ui.detail?.kind === "market" && ui.detail.id === marketLinkId && sharedMarket
    ? { ...ui, detail: { ...ui.detail, id: sharedMarket.account } }
    : ui, [ui, marketLinkId, sharedMarket]);
  const sharedLink = link?.kind === "market" && sharedMarket ? { ...link, id: sharedMarket.account } : link;
  const snapshot: Snapshot = useMemo(() => {
    const base = sceneSnapshot("new");
    const b = account.balances;
    return {
      ...base,
      liveDemoTrades: predict ? "configured" : KORA_RPC ? "unavailable" : "sponsor-unavailable",
      now,
      follows,
      teams,
      suggested,
      slate: slate?.payload.games ?? [],
      region,
      positions: mapped.positions,
      marketResults,
      streams,
      readings,
      wallet: {
        signedIn: !!me,
        via: me ? (account.via ?? me.via) : null,
        balancesPending: b === null,
        usdc: b?.usdc ?? null,
        demo: b?.demo ?? null,
        sol: b?.sol ?? null,
        ackStream: me?.acks.stream ?? false,
        ackGame: me?.acks.game ?? false,
        noDevnet: account.noDevnet,
        ofac: me?.ofac ?? false,
      },
    };
  }, [now, slate, follows, teams, suggested, me, account.balances, account.via, account.noDevnet, region, mapped.positions, marketResults, streams, readings]);
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const view = useMemo(() => buildScreen(snapshot, resolvedUi), [snapshot, resolvedUi]);
  // The open ticket shows its own trade. Anywhere else, such as a claim from Positions, the toast does.
  const { trade } = ui;
  const inTicket = view.kind === "screen" && view.detail?.kind === "market" && view.detail.trade !== null;
  const spent = trade !== null && toast === trade.text && (inTicket || tradeOutdated(trade, marketStatus(snapshot, trade.marketId)));
  const shownToast = spent ? null : inTicket ? toast : toast ?? (trade?.state === "running" ? trade.text : null);

  const openTarget = useCallback((t: OpenTarget) => setUi(u => reduceUi(u, t.kind === "game" ? { type: "open-game", id: t.id } : { type: "open-market", id: t.id })), []);
  const alerts = useAlerts({ client, wallet: me?.wallet, snapshot, say, onOpen: openTarget });
  const changeLocalFollow = useCallback((key: string, following: boolean) => {
    const current = loadFollows(window.localStorage);
    const next = following ? [...new Set([...current, key])] : current.filter(f => f !== key);
    saveFollows(window.localStorage, next);
    setLocalFollows(next);
  }, []);
  const followToast = useFollowLink(link, snapshot, localFollows !== null, changeLocalFollow);

  const ackKind: "stream" | "game" = ui.detail?.kind === "game" ? "game" : "stream";

  const swap = useCallback(
    async (plan: SwapPlan | null) => {
      if (!plan || !me || !env.accountUrl) throw new Error("Nothing to swap right now");
      await runSwap({ base: env.accountUrl, taker: me.wallet, plan, sign: tx => account.signTransaction(tx, "solana:mainnet") });
      await account.refreshBalances();
    },
    [me, account],
  );

  const dispatch = useCallback(
    (a: Action) => {
      if (isUiAction(a)) return setUi(u => reduceUi(u, a));
      if (a.type === "check") {
        const source = snapshot.streams.flatMap(stream => stream.markets).find(m => m.id === a.marketId);
        const { readingsProgram, readingsRpc, predictRpc } = chainEnv;
        if (!source || !readingsProgram || !readingsRpc || !predictRpc) return say("Live verification is unavailable.");
        setUi(u => reduceUi(u, { type: "check-running", marketId: a.marketId }));
        void loadCheckerFromApp()
          .then(checker => checkLiveReport({ source, checker, readingsProgram: address(readingsProgram), readingsRpc, predictRpc }))
          .catch(e => ({ error: e instanceof Error ? e.message : String(e) }))
          .then(result => setUi(u => reduceUi(u, { type: "check-result", marketId: a.marketId, result })));
        return;
      }
      if (a.type === "toggle-follow") {
        const r = toggleFollow(snapshot, a.name);
        if (r.rejected) return say("Only Teams and leagues can be Followed.");
        changeLocalFollow(a.name, r.follows.includes(a.name));
        if (me) {
          const saved = r.follows.includes(a.name)
            ? [...new Set([...me.follows, a.name])]
            : me.follows.filter(f => f !== a.name);
          void client?.setFollows(saved).then(() => account.refresh());
        }
        return;
      }
      const route = routeIntent(a, { signedIn: !!me });
      if (route.do === "open") return setSheet(route.sheet);
      if (a.type === "faucet") {
        if (!me) return say(FAUCET_FAILED);
        void getDemoUsdc(() => claimFaucet("", me.wallet)).then(r => {
          say(r.message);
          if (r.ok) void account.refreshBalances();
        });
        return;
      }
      if (a.type === "claim-game") {
        const ids = planGameClaims(a, mapped.positions, marketResults);
        if (ids.length === 0) return say(mapped.positions.some(p => p.gameId === a.gameId && p.marketIdHash && marketResults[p.marketIdHash]) ? "Nothing to claim here. Jupiter closes lost positions itself." : "Polymarket hasn't settled this yet.");
        if (!url || !env.mainnetRpc) return say("Games aren't set up in this build.");
        void (async () => {
          let sent = 0;
          for (const positionPubkey of ids) {
            const r = await runGameClaim({ base: url, rpc: env.mainnetRpc!, positionPubkey, sign: tx => account.signTransaction(tx, "solana:mainnet") });
            if (r.signature) sent++;
          }
          say(sent > 0 ? "Claim sent. Your USDC arrives in a moment." : "Jupiter pays this out on its own, no claim needed.");
          await Promise.all([refreshPositions(), account.refreshBalances()]);
        })().catch(e => say(e instanceof Error ? e.message : "The claim did not go through."));
        return;
      }
      const isGameTrade = a.type === "sell-game-position" || ((a.type === "buy" || a.type === "sell") && a.target.kind === "game");
      if (isGameTrade) {
        const plan = planGameTrade(a, ui.detail, (slate?.payload.games ?? []) as never, mapped.positions);
        if ("error" in plan) return say(plan.error);
        if (!url || !env.mainnetRpc) return say("Games aren't set up in this build.");
        void runGameOrder({ base: url, rpc: env.mainnetRpc, order: plan, sign: tx => account.signTransaction(tx, "solana:mainnet") })
          .then(async () => {
            say(plan.kind === "buy" ? "Order sent. It fills on Polymarket in a moment." : "Sell sent. It fills on Polymarket in a moment.");
            await Promise.all([refreshPositions(), account.refreshBalances()]);
          })
          .catch(e => say(e instanceof GameOrderError && e.reason === "moved" ? `${e.message} Now ${e.priceCents}¢.` : e instanceof Error ? e.message : "The order did not go through."));
        return;
      }
      if (a.type === "buy" || a.type === "sell" || a.type === "claim-market" || a.type === "redeem-pairs") {
        if (!me || region === "blocked") return say("Demo trading is unavailable.");
        if (!predict) return say(KORA_RPC ? "Demo trading is unavailable." : SPONSOR_UNAVAILABLE);
        if (account.noDevnet) return say("Your wallet doesn't support the demo network.");
        const order = a.type === "buy" || a.type === "sell" ? a : null;
        if (order && !me.acks.stream) return setSheet("first-trade");
        const id = "marketId" in a ? a.marketId : a.target.id;
        const source = snapshot.streams.flatMap(stream => stream.markets).find(market => market.id === id);
        if (!source) return say("This demo market is unavailable.");
        const detail = resolvedUi.detail;
        const side = detail?.kind === "market" && detail.id === id ? detail.side : undefined;
        if (tradeRunning.current) return say("Your last trade is still going through.");
        tradeRunning.current = true;
        const show = (state: TradeState["state"], text: string) => setUi(u => reduceUi(u, { type: "trade", trade: { marketId: id, state, text, market: marketStatus(latestSnapshot.current, id) } }));
        show("running", "Starting…");
        void predict({
          onStep: text => show("running", text),
          source, wallet: me.wallet, type: a.type, side: side ?? source.positions?.[0]?.side ?? "YES",
          amount: order?.amount ?? 0, tolerancePct: resolvedUi.slippagePct,
          sign: async (tx, chain) => {
            if (activeWallet.current !== me.wallet) throw new Error("The signed-in wallet changed.");
            const signed = await account.signTransaction(tx, chain);
            if (activeWallet.current !== me.wallet) throw new Error("The signed-in wallet changed.");
            return signed;
          },
        }).then(async message => {
          tradeRunning.current = false;
          show("done", message);
          say(message);
          await Promise.all([refreshStreamHoldings(), account.refreshBalances()]);
        }, e => {
          tradeRunning.current = false;
          const message = e instanceof Error ? e.message : "The demo transaction did not go through.";
          show("failed", message);
          say(message);
        });
      }
    },
    [snapshot, me, client, account, say, changeLocalFollow, ui.detail, slate, mapped.positions, marketResults, url, refreshPositions, refreshStreamHoldings, resolvedUi, region],
  );

  const accountSlot = me ? (
    <details className="text-xs">
      <summary className={`${ghostButton} !min-h-9 w-fit cursor-pointer`}>Account</summary>
      <div className="mt-1 space-y-1 rounded-[6px] border p-2" style={{ borderColor: "rgba(128,128,128,.3)" }}>
        <p className="break-all font-mono">{me.wallet}</p>
        {account.via === "email" && privy && (
          <button type="button" className={ghostButton} onClick={() => void privy.exportKey().catch(() => say("Couldn't open Export key. Try again."))}>
            Export key
          </button>
        )}{" "}
        <AlertSettings prefs={alerts.prefs} targets={alerts.targets} permission={alerts.permission} onChange={alerts.change} onAllow={alerts.allow} />
        <button type="button" className={ghostButton} onClick={() => void account.signOut()}>
          Sign out
        </button>
      </div>
    </details>
  ) : null;

  if (url && !slate && !marketLinkId && tab === "games") return <p className="p-6">{down ? "Games are unavailable right now." : "Loading the Slate…"}</p>;
  return (
    <>
      <GameDayScreen view={view} dispatch={dispatch} toast={shownToast} accountSlot={accountSlot} positionsSlot={me && client ? <GameDayRecap key={me.wallet} client={client} wallet={me.wallet} /> : undefined} shared={sharedLink} followToast={followToast} />
      {sheet === "sign-in" && !me && (
        <SignInSheet
          onClose={() => setSheet(null)}
          privy={privy}
          wallets={account.wallets}
          inAppBrowser={!!inAppBrowser(window.navigator.userAgent)}
          onPrivyLoggedIn={async () => {
            await account.signInPrivy(localFollows ?? []);
            setSheet(null);
          }}
          onWallet={async w => {
            await account.signInWallet(w, localFollows ?? []);
            setSheet(null);
          }}
        />
      )}
      {sheet === "first-trade" && me && (
        <FirstTradeSheetView
          kind={ackKind}
          onClose={() => setSheet(null)}
          onConfirm={async () => {
            await client!.acknowledge(ackKind);
            await account.refresh();
            setSheet(null);
          }}
        />
      )}
      {sheet === "deposit" && me && (
        <DepositSheet
          address={me.wallet}
          balances={account.balances}
          solUsd={solUsd}
          onClose={() => setSheet(null)}
          onGetUsdc={() => {
            const lamports = account.balances?.lamports;
            return swap(lamports != null ? getUsdcPlan({ lamports }) : null);
          }}
          onTopUp={() => {
            const lamports = account.balances?.lamports;
            return swap(lamports != null && solUsd ? topUpPlan({ lamports, solUsd }) : null);
          }}
        />
      )}
    </>
  );
}
