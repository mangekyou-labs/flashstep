import { describe, expect, it } from "vitest";
import type { GamePosition, SlateGame } from "~/screen-model";
import { planGameClaims, planGameTrade } from "./plan";

const slate = [
  {
    id: "g1", league: "EPL", home: "Arsenal", away: "Chelsea", kickoffAt: 0, phase: "inplay", minute: 1, score: [0, 0],
    prices: { home: 64, draw: 23, away: 15 }, pricesAt: 0, volume: 1,
    marketIds: { home: "M0", draw: "M1", away: "M2" },
  } as SlateGame,
];
const held: GamePosition[] = [{ id: "PosA", gameId: "g1", label: "Draw", kind: "result", result: "draw", side: "NO", contracts: 5, cost: 4 }];
const detail = (over: object) => ({ kind: "game" as const, id: "g1", mode: "buy" as const, ...over });

describe("planning a Game trade from the ticket", () => {
  it("buys YES at the displayed YES price", () => {
    const r = planGameTrade({ type: "buy", target: { kind: "game", id: "g1" }, amount: 10 }, detail({ result: "home", side: "YES" }), slate, held);
    expect(r).toEqual({ kind: "buy", marketId: "M0", isYes: true, usd: 10, expectedPriceCents: 64 });
  });
  it("buys NO at 100 minus the YES price", () => {
    const r = planGameTrade({ type: "buy", target: { kind: "game", id: "g1" }, amount: 25 }, detail({ result: "away", side: "NO" }), slate, held);
    expect(r).toEqual({ kind: "buy", marketId: "M2", isYes: false, usd: 25, expectedPriceCents: 85 });
  });
  it("defaults to the home result and YES, as the ticket does", () => {
    expect(planGameTrade({ type: "buy", target: { kind: "game", id: "g1" }, amount: 5 }, detail({}), slate, [])).toMatchObject({ marketId: "M0", isYes: true });
  });
  it("sells the held position for the open result and side", () => {
    const r = planGameTrade({ type: "sell", target: { kind: "game", id: "g1" }, amount: 0 }, detail({ mode: "sell", result: "draw", side: "NO" }), slate, held);
    expect(r).toEqual({ kind: "sell", positionPubkey: "PosA" });
  });
  it("sells a position from its row", () => {
    expect(planGameTrade({ type: "sell-game-position", gameId: "g1", positionId: "PosA" }, null, slate, held)).toEqual({ kind: "sell", positionPubkey: "PosA" });
  });
  it("says so when there is nothing to sell or the Game isn't on the Slate", () => {
    expect(planGameTrade({ type: "sell", target: { kind: "game", id: "g1" }, amount: 0 }, detail({ mode: "sell", result: "home", side: "YES" }), slate, held)).toEqual({ error: "You don't hold that." });
    expect(planGameTrade({ type: "buy", target: { kind: "game", id: "nope" }, amount: 5 }, detail({}), slate, held)).toEqual({ error: "That Game isn't on the Slate." });
  });
});

describe("planning a claim from the Claim button", () => {
  const mk = (id: string, hash: string, over: Partial<GamePosition> = {}): GamePosition => ({ id, gameId: "g1", label: "x", kind: "result", result: "home", side: "YES", contracts: 1, cost: 1, marketIdHash: hash, ...over });
  const positions = [mk("A", "ha"), mk("B", "hb"), mk("C", "hc", { claimed: true }), mk("D", "hd", { gameId: "g2" })];
  const results = { ha: "yes", hb: "no", hc: "yes", hd: "yes" } as const;

  it("claims every winning, unclaimed position of the Game, and nothing from another Game or a lost one", () => {
    expect(planGameClaims({ type: "claim-game", gameId: "g1" }, positions, results)).toEqual(["A"]);
  });
  it("skips a position whose MarketResult isn't on chain yet", () => {
    expect(planGameClaims({ type: "claim-game", gameId: "g1" }, positions, { ha: "yes" })).toEqual(["A"]);
  });
  it("pays a Split to either side", () => {
    expect(planGameClaims({ type: "claim-game", gameId: "g1" }, positions, { ha: "split", hb: "split" })).toEqual(["A", "B"]);
  });
  it("is empty when nothing is settled", () => {
    expect(planGameClaims({ type: "claim-game", gameId: "g1" }, positions, {})).toEqual([]);
  });
});
