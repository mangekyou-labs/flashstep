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
};

/** The Slate payload's Games carry the three moneyline market ids, which the screen model's type leaves out. */
type SlateWithMarkets = SlateGame & { marketIds?: Record<string, string | null> };

const RESULTS: Result[] = ["home", "draw", "away"];

export function positionsFromJupiter(raw: JupPosition[], slate: SlateWithMarkets[]): { positions: GamePosition[]; gameIds: string[]; unmapped: number } {
  const byMarket = new Map<string, { game: SlateWithMarkets; result: Result }>();
  for (const g of slate) for (const r of RESULTS) if (g.marketIds?.[r]) byMarket.set(g.marketIds[r]!, { game: g, result: r });
  const positions: GamePosition[] = [];
  let unmapped = 0;
  for (const p of raw) {
    const contracts = p.contractsDecimal !== undefined ? Number(p.contractsDecimal) : Number(p.contractsMicro ?? 0) / 1e6;
    if (!(contracts > 0)) continue; // closed or empty
    const hit = byMarket.get(p.marketId);
    if (!hit) {
      unmapped++;
      continue;
    }
    positions.push({
      id: p.pubkey,
      gameId: hit.game.id,
      label: hit.result === "home" ? hit.game.home : hit.result === "away" ? hit.game.away : "Draw",
      kind: "result",
      result: hit.result,
      side: p.isYes ? "YES" : "NO",
      contracts,
      cost: Number(p.totalCostUsd ?? 0) / 1e6,
      claimed: p.claimed === true,
    });
  }
  return { positions, gameIds: [...new Set(positions.map(p => p.gameId))], unmapped };
}
