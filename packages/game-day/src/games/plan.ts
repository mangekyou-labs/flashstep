/** Turns a ticket intent into the order the Slate service will build. Pure. */
import { payout } from "~/screen-model/derive";
import type { Action, DetailState, GamePosition, MarketOutcome, SlateGame } from "~/screen-model";
import type { GameOrder } from "./orders";

type SlateWithMarkets = SlateGame & { marketIds?: Record<string, string | null> };

export function planGameTrade(a: Action, detail: DetailState | null, slate: SlateWithMarkets[], held: GamePosition[]): GameOrder | { error: string } {
  if (a.type === "sell-game-position") {
    return held.some(p => p.id === a.positionId) ? { kind: "sell", positionPubkey: a.positionId } : { error: "You don't hold that." };
  }
  if ((a.type !== "buy" && a.type !== "sell") || a.target.kind !== "game") return { error: "That isn't a Game trade." };
  const game = slate.find(g => g.id === a.target.id);
  if (!game) return { error: "That Game isn't on the Slate." };
  const d = detail?.kind === "game" && detail.id === game.id ? detail : null;
  const result = d?.result ?? held.find(p => p.gameId === game.id && p.kind === "result")?.result ?? "home";
  const side = d?.side ?? "YES";
  if (a.type === "sell") {
    const p = held.find(x => x.gameId === game.id && x.kind === "result" && x.result === result && x.side === side);
    return p ? { kind: "sell", positionPubkey: p.id } : { error: "You don't hold that." };
  }
  const marketId = game.marketIds?.[result];
  if (!marketId) return { error: "That result can't be traded right now." };
  const yes = game.prices[result];
  return { kind: "buy", marketId, isYes: side === "YES", usd: a.amount, expectedPriceCents: side === "YES" ? yes : 100 - yes };
}

/** The positions a Claim button claims: this Game's unclaimed ones whose `MarketResult` is on chain and that pay something. A lost position has nothing to claim; Jupiter closes it. */
export function planGameClaims(a: Extract<Action, { type: "claim-game" }>, held: GamePosition[], results: Record<string, MarketOutcome>): string[] {
  return held.filter(p => p.gameId === a.gameId && !p.claimed && p.marketIdHash !== undefined && results[p.marketIdHash] !== undefined && payout(results[p.marketIdHash], p) > 0).map(p => p.id);
}
