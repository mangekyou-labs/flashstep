import { describe, expect, it } from "vitest";
import type { SlateGame } from "~/screen-model";
import { positionsFromJupiter } from "./positions";

const game = (over: Partial<SlateGame> & { marketIds: Record<string, string | null> }): SlateGame & { marketIds: Record<string, string | null> } => ({
  id: "g1", league: "Premier League", home: "Arsenal", away: "Chelsea", kickoffAt: 0, phase: "inplay", minute: 10, score: [0, 0],
  prices: { home: 64, draw: 23, away: 15 }, pricesAt: 0, volume: 1, ...over,
});
const slate = [game({ marketIds: { home: "POLY-g1-0", draw: "POLY-g1-1", away: "POLY-g1-2" } })];

describe("Jupiter positions on the Slate", () => {
  it("maps a held result to the Game, side and result, marked at contracts and cost in dollars", () => {
    const r = positionsFromJupiter(
      [{ pubkey: "PosA", marketId: "POLY-g1-1", isYes: false, contractsDecimal: "12.5", totalCostUsd: "8250000", claimed: false }],
      slate,
    );
    expect(r.positions).toEqual([{ id: "PosA", gameId: "g1", label: "Draw", kind: "result", result: "draw", side: "NO", contracts: 12.5, cost: 8.25, claimed: false }]);
  });

  it("labels a team result with the team name and ignores markets that aren't on the Slate or aren't results", () => {
    const r = positionsFromJupiter(
      [
        { pubkey: "PosB", marketId: "POLY-g1-0", isYes: true, contractsDecimal: "5", totalCostUsd: "3000000" },
        { pubkey: "PosC", marketId: "POLY-other-0", isYes: true, contractsDecimal: "5", totalCostUsd: "3000000" },
        { pubkey: "PosD", marketId: "POLY-g1-0", isYes: true, contractsDecimal: "0", totalCostUsd: "0" },
      ],
      slate,
    );
    expect(r.positions.map(p => [p.id, p.label])).toEqual([["PosB", "Arsenal"]]);
    expect(r.unmapped).toBe(1); // held, but on no Game we show
  });

  it("returns the held Game ids so the Slate keeps polling them", () => {
    const r = positionsFromJupiter([{ pubkey: "PosB", marketId: "POLY-g1-2", isYes: true, contractsDecimal: "1", totalCostUsd: "100000" }], slate);
    expect(r.gameIds).toEqual(["g1"]);
  });
});
