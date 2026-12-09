"use client";

/**
 * The Game-day screen with the Games tab on the live Slate service, plus sign-in and the first-trade path.
 * Sign-in is asked only at the first trade, faucet or claim (`routeIntent`). Streams still read fixtures, so
 * `buy` and `sell` have nothing to send yet; they stop at a toast until the order tickets land.
 */
import { claimFaucet } from "@flashstep/predict-client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FAUCET_FAILED, getDemoUsdc } from "~/auth/faucet";
import { type Sheet, routeIntent } from "~/auth/sheets";
import { fetchSolUsd, getUsdcPlan, runSwap, type SwapPlan, topUpPlan } from "~/auth/swap";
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
import { connectSlate, fetchSuggested, fetchTeams, type SlatePayload } from "~/slate/client";
import { DepositSheet, FirstTradeSheetView, SignInSheet } from "./AuthSheets";
import { GameDayScreen } from "./GameDayScreen";
import { type PrivyApi, usePrivyApi } from "./privy-context";
import { ghostButton } from "./kit";
import { useAccount } from "./useAccount";

const PrivyRoot = dynamic(() => import("./PrivyBridge"), { ssr: false });

const env = {
  accountUrl: process.env.NEXT_PUBLIC_ACCOUNT_URL,
  mainnetRpc: process.env.NEXT_PUBLIC_MAINNET_RPC,
  devnetRpc: process.env.NEXT_PUBLIC_DEVNET_RPC,
  demoMint: process.env.NEXT_PUBLIC_DEMO_MINT,
};
const PREDICT_URL = process.env.NEXT_PUBLIC_PREDICT_URL;
const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

export function LiveGameDay(props: { url: string; tab: TabId }) {
  // Privy loads only when configured, so the rest works without an app id.
  return PRIVY_APP_ID ? (
    <PrivyRoot appId={PRIVY_APP_ID}>
      <Live {...props} />
    </PrivyRoot>
  ) : (
    <Live {...props} />
  );
}

function Live({ url, tab }: { url: string; tab: TabId }) {
  const privy: PrivyApi | null = usePrivyApi();
  const account = useAccount(env, privy);
  const { me, client } = account;

  const [slate, setSlate] = useState<{ payload: SlatePayload; offsetMs: number } | null>(null);
  const [down, setDown] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const [localFollows, setLocalFollows] = useState<string[]>([]);
  const [teams, setTeams] = useState<TeamEntry[]>([]);
  const [suggested, setSuggested] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [solUsd, setSolUsd] = useState<number | null>(null);
  const [ui, setUi] = useState(() => initialUi({ tab: tab === "positions" ? "games" : tab }));

  const say = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 2600);
  }, []);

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
  useEffect(() => setLocalFollows(loadFollows(window.localStorage)), []);
  useEffect(() => {
    void fetchTeams(url).then(setTeams);
  }, [url]);
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // Jupiter suggests Games per wallet; the Slate service keeps them to the Slate.
  const wallet = me?.wallet;
  useEffect(() => {
    if (!wallet) return setSuggested([]);
    void fetchSuggested(url, wallet).then(setSuggested);
  }, [url, wallet]);
  useEffect(() => {
    if (sheet === "deposit" && wallet && env.accountUrl) void fetchSolUsd({ base: env.accountUrl, taker: wallet }).then(setSolUsd);
  }, [sheet, wallet]);

  const follows = me ? me.follows : localFollows;

  const snapshot: Snapshot = useMemo(() => {
    const base = sceneSnapshot("new");
    const now = Math.floor((clock + (slate?.offsetMs ?? 0)) / 1000);
    const b = account.balances;
    return {
      ...base,
      now,
      follows,
      teams,
      suggested,
      slate: slate?.payload.games ?? [],
      positions: [],
      streams: [],
      readings: {},
      wallet: {
        signedIn: !!me,
        via: me ? (account.via ?? me.via) : null,
        usdc: b?.usdc ?? 0,
        demo: b?.demo ?? 0,
        sol: b?.sol ?? 0,
        ackStream: me?.acks.stream ?? false,
        ackGame: me?.acks.game ?? false,
        noDevnet: account.noDevnet,
      },
    };
  }, [clock, slate, follows, teams, suggested, me, account.balances, account.via, account.noDevnet]);
  const view = useMemo(() => buildScreen(snapshot, ui), [snapshot, ui]);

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
      if (a.type === "toggle-follow") {
        const r = toggleFollow(snapshot, a.name);
        if (r.rejected) return say("Only Teams and leagues can be Followed.");
        setLocalFollows(r.follows);
        saveFollows(window.localStorage, r.follows);
        if (me) void client?.setFollows(r.follows).then(() => account.refresh());
        return;
      }
      const route = routeIntent(a, { signedIn: !!me });
      if (route.do === "open") return setSheet(route.sheet);
      if (a.type === "faucet") {
        if (!me || !PREDICT_URL) return say(FAUCET_FAILED);
        void getDemoUsdc(() => claimFaucet(PREDICT_URL, me.wallet)).then(r => {
          say(r.message);
          if (r.ok) void account.refreshBalances();
        });
        return;
      }
      if (a.type === "buy" || a.type === "sell") return say("Trading isn't live in this build yet.");
    },
    [snapshot, me, client, account, say],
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
        <button type="button" className={ghostButton} onClick={() => void account.signOut()}>
          Sign out
        </button>
      </div>
    </details>
  ) : null;

  if (!slate) return <p className="p-6">{down ? "Games are unavailable right now." : "Loading the Slate…"}</p>;
  return (
    <>
      <GameDayScreen view={view} dispatch={dispatch} toast={toast} accountSlot={accountSlot} />
      {sheet === "sign-in" && !me && (
        <SignInSheet
          onClose={() => setSheet(null)}
          privy={privy}
          wallets={account.wallets}
          onPrivyLoggedIn={async () => {
            await account.signInPrivy(localFollows);
            setSheet(null);
          }}
          onWallet={async w => {
            await account.signInWallet(w, localFollows);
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
          onGetUsdc={() => swap(getUsdcPlan({ lamports: account.balances?.lamports ?? 0 }))}
          onTopUp={() => swap(solUsd ? topUpPlan({ lamports: account.balances?.lamports ?? 0, solUsd }) : null)}
        />
      )}
    </>
  );
}
