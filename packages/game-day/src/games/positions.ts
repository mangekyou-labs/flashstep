/** Jupiter Position accounts (from `/game/positions`) to the screen model's Game positions. */
import type { GamePosition, Result, SlateGame } from "~/screen-model";

export type JupPosition = {
  pubkey: string;
  marketId: string;
  isYes: boolean;
  contractsDecimal?: string;
  contractsMicro?: string;
  totalCostUsd?: string; // micro USD
  claimed?: boolean;
  /** Jupiter's 32-hex market id: the seed of the market's MarketResult PDA. */
  marketIdHash?: string;
  /** The event (the Game) the market belongs to. */
  eventId?: string;
  /** Mark of the held side, micro USD per contract. */
  markPriceUsd?: string;
  marketMetadata?: { title?: string };
};

/** The Slate payload's Games carry the three moneyline market ids, which the screen model's type leaves out. */
type SlateWithMarkets = SlateGame & { marketIds?: Record<string, string | null> };

const RESULTS: Result[] = ["home", "draw", "away"];

export function positionsFromJupiter(raw: JupPosition[], slate: SlateWithMarkets[]): { positions: GamePosition[]; gameIds: string[]; eventIds: string[]; unmapped: number } {
  const byMarket = new Map<string, { game: SlateWithMarkets; result: Result }>();
  for (const g of slate) for (const r of RESULTS) if (g.marketIds?.[r]) byMarket.set(g.marketIds[r]!, { game: g, result: r });
  const byEvent = new Map(slate.map(g => [g.id, g]));
  const positions: GamePosition[] = [];
  const eventIds = new Set<string>();
  let unmapped = 0;
  for (const p of raw) {
    const contracts = p.contractsDecimal !== undefined ? Number(p.contractsDecimal) : Number(p.contractsMicro ?? 0) / 1e6;
    if (!(contracts > 0)) continue; // closed or empty
    if (p.eventId) eventIds.add(p.eventId);
    const common = {
      id: p.pubkey,
      side: (p.isYes ? "YES" : "NO") as "YES" | "NO",
      contracts,
      cost: Number(p.totalCostUsd ?? 0) / 1e6,
      claimed: p.claimed === true,
      ...(p.marketIdHash ? { marketIdHash: p.marketIdHash } : {}),
    };
    const hit = byMarket.get(p.marketId);
    if (hit) {
      positions.push({
        ...common,
        gameId: hit.game.id,
        label: hit.result === "home" ? hit.game.home : hit.result === "away" ? hit.game.away : "Draw",
        kind: "result",
        result: hit.result,
      });
      continue;
    }
    // A total, spread, exact score or other football market on a Game we carry. Football only: the Slate carries only football.
    const game = p.eventId ? byEvent.get(p.eventId) : undefined;
    if (!game) {
      unmapped++;
      continue;
    }
    const held = Number(p.markPriceUsd);
    positions.push({
      id: common.id,
      gameId: game.id,
      label: p.marketMetadata?.title ?? "Other market",
      kind: "other",
      ...(Number.isFinite(held) && p.markPriceUsd !== undefined ? { otherPrice: Math.round((p.isYes ? held : 1e6 - held) / 10_000) } : {}),
      side: common.side,
      contracts,
      cost: common.cost,
      claimed: common.claimed,
      ...(common.marketIdHash ? { marketIdHash: common.marketIdHash } : {}),
    });
  }
  return { positions, gameIds: [...new Set(positions.map(p => p.gameId))], eventIds: [...eventIds], unmapped };
}
