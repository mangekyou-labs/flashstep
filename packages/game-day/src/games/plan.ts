/** Turns a ticket intent into the order the Slate service will build. Pure. */
import type { Action, DetailState, GamePosition, SlateGame } from "~/screen-model";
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
