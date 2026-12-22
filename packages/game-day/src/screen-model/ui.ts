/** UI state the screen model needs (selected tab, filters, open detail) and the pure reducer for it. */
import type { MarketStatus, Result, Side } from "./types";
import type { TabId } from "./views";

export type DetailState =
  | { kind: "game"; id: string; result?: Result; side?: Side; mode: "buy" | "sell" }
  | { kind: "market"; id: string; side?: Side; mode: "buy" | "sell" };

/** The Check on a market's report: absent = not run. */
export type CheckState = "running" | { ok: true } | { ok: false; why: string } | { error: string };

/**
 * The Trader's latest demo trade, claim or redemption: which step it is on, then how it ended. `market` is the market's
 * status when that was said: once the status changes, a finished trade's message is old news and the screen drops it.
 */
export type TradeState = { marketId: string; state: "running" | "done" | "failed"; text: string; market: MarketStatus | undefined };

/** Whether a finished trade's message is about a state its market has left. A running trade is never outdated. */
export const tradeOutdated = (trade: TradeState, now: MarketStatus | undefined): boolean => trade.state !== "running" && trade.market !== now;

export type Panel = null | "whatif" | "details" | "liquidity";

export type UiState = {
  tab: TabId;
  league: string; // "All" or a league name
  streamId: string | null;
  whatIf: Record<string, Result | undefined>;
  panel: Panel;
  detail: DetailState | null;
  amountText: string | null; // null means the default for the market kind
  slippagePct: number;
  nudgeDismissed: boolean;
  checks: Record<string, CheckState>;
  trade: TradeState | null;
  /** Typed in the Team search. */
  teamQuery: string;
  /** Followed Games shown as one-line rows that the Trader has expanded. */
  expanded: string[];
};

export const initialUi = (over: Partial<UiState> = {}): UiState => ({
  tab: "positions",
  league: "All",
  streamId: null,
  whatIf: {},
  panel: null,
  detail: null,
  amountText: null,
  slippagePct: 2,
  nudgeDismissed: false,
  checks: {},
  trade: null,
  teamQuery: "",
  expanded: [],
  ...over,
});

/** Actions the model handles itself, by changing UI state. */
export type UiAction =
  | { type: "tab"; tab: TabId }
  | { type: "league"; league: string }
  | { type: "stream"; id: string }
  | { type: "what-if"; gameId: string; result: Result }
  | { type: "clear-what-if" }
  | { type: "panel"; panel: Exclude<Panel, null> }
  | { type: "open-game"; id: string; result?: Result; side?: Side; mode?: "buy" | "sell" }
  | { type: "open-market"; id: string; side?: Side; mode?: "buy" | "sell" }
  | { type: "close-detail" }
  | { type: "pick-result"; result: Result }
  | { type: "pick-side"; side: Side }
  | { type: "amount"; text: string }
  | { type: "slippage"; pct: number }
  | { type: "dismiss-nudge" }
  | { type: "check-running"; marketId: string }
  | { type: "check-result"; marketId: string; result: Exclude<CheckState, "running"> }
  | { type: "trade"; trade: TradeState }
  | { type: "team-query"; text: string }
  | { type: "toggle-row"; id: string };

/** Actions that need the outside world (wallet, Jupiter, Predict). Later tickets handle these. */
export type Intent =
  | { type: "sign-in" }
  | { type: "faucet" }
  | { type: "deposit" }
  | { type: "first-trade" }
  | { type: "claim-game"; gameId: string }
  | { type: "claim-market"; marketId: string }
  | { type: "redeem-pairs"; marketId: string }
  | { type: "sell-game-position"; gameId: string; positionId: string }
  | { type: "toggle-follow"; name: string }
  | { type: "buy" | "sell"; target: { kind: "game" | "market"; id: string }; amount: number }
  | { type: "check"; marketId: string }
  | { type: "about" };

export type Action = UiAction | Intent;

export const isUiAction = (a: Action): a is UiAction =>
  [
    "tab",
    "league",
    "stream",
    "what-if",
    "clear-what-if",
    "panel",
    "open-game",
    "open-market",
    "close-detail",
    "pick-result",
    "pick-side",
    "amount",
    "slippage",
    "dismiss-nudge",
    "check-running",
    "check-result",
    "trade",
    "team-query",
    "toggle-row",
  ].includes(a.type);

/** A confirmed trade's message goes once the Trader starts on the next order. A failure stays until another trade replaces it: it may name a transaction to check. */
const NEXT_ORDER: UiAction["type"][] = ["open-game", "open-market", "close-detail", "pick-side", "amount", "slippage"];

export function reduceUi(before: UiState, a: UiAction): UiState {
  const ui = before.trade?.state === "done" && NEXT_ORDER.includes(a.type) ? { ...before, trade: null } : before;
  switch (a.type) {
    case "tab":
      return { ...ui, tab: a.tab };
    case "league":
      return { ...ui, league: a.league };
    case "stream":
      return { ...ui, streamId: a.id };
    case "what-if":
      return { ...ui, whatIf: { ...ui.whatIf, [a.gameId]: ui.whatIf[a.gameId] === a.result ? undefined : a.result } };
    case "clear-what-if":
      return { ...ui, whatIf: {} };
    case "panel":
      return { ...ui, panel: ui.panel === a.panel ? null : a.panel };
    case "open-game":
      return {
        ...ui,
        amountText: null,
        detail: { kind: "game", id: a.id, result: a.result, side: a.side, mode: a.mode ?? "buy" },
      };
    case "open-market":
      return { ...ui, amountText: null, detail: { kind: "market", id: a.id, side: a.side, mode: a.mode ?? "buy" } };
    case "close-detail":
      return { ...ui, detail: null };
    case "pick-result":
      return ui.detail?.kind === "game" ? { ...ui, detail: { ...ui.detail, result: a.result } } : ui;
    case "pick-side":
      return ui.detail ? { ...ui, detail: { ...ui.detail, side: a.side } } : ui;
    case "amount":
      return { ...ui, amountText: a.text.replace(/[^\d.]/g, "") };
    case "slippage":
      return { ...ui, slippagePct: a.pct };
    case "dismiss-nudge":
      return { ...ui, nudgeDismissed: true };
    case "check-running":
      return { ...ui, checks: { ...ui.checks, [a.marketId]: "running" } };
    case "check-result":
      return { ...ui, checks: { ...ui.checks, [a.marketId]: a.result } }
    case "trade":
      return { ...ui, trade: a.trade };
    case "team-query":
      return { ...ui, teamQuery: a.text.slice(0, 40) };
    case "toggle-row":
      return { ...ui, expanded: ui.expanded.includes(a.id) ? ui.expanded.filter(x => x !== a.id) : [...ui.expanded, a.id] };
  }
}
