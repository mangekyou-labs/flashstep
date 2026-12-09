/** A Game from full time to claimed, and the football positions held beside the moneyline. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi } from "./index";
import { sceneSnapshot } from "./fixtures";
import type { GamePosition, Snapshot } from "./types";

const H1 = "11111111111111111111111111111111"; // moneyline YES on Arsenal
const H2 = "22222222222222222222222222222222"; // Over 2.5 goals

const pos = (over: Partial<GamePosition> & Pick<GamePosition, "id" | "side">): GamePosition => ({
  gameId: "ars-che", label: "Arsenal", kind: "result", result: "home", contracts: 10, cost: 6, marketIdHash: H1, ...over,
});

/** The live scene with Arsenal v Chelsea moved to `phase` and the Trader holding only `held`. */
function snapWith(phase: "inplay" | "fulltime" | "resolved", held: GamePosition[], results: Snapshot["marketResults"] = {}, tweak: (s: Snapshot) => void = () => {}): Snapshot {
  const s = sceneSnapshot("live");
  s.slate = s.slate.map(g => (g.id === "ars-che" ? { ...g, phase, fulltimeAt: s.now - 10, score: [2, 1] as [number, number] } : g));
  s.positions = held;
  s.marketResults = results;
  tweak(s);
  return s;
}
function screen(s: Snapshot, ui = initialUi({ tab: "positions" })) {
  const v = buildScreen(s, ui);
  if (v.kind !== "screen") throw new Error("blocked");
  return v;
}
/** Game claim rows only: the fixture's Demo Stream market has a Split of its own to claim. */
const gameClaims = (s: Snapshot) => screen(s).positions.claim.filter(r => !r.demo);
const card = (s: Snapshot) => {
  const v = screen(s, initialUi({ tab: "games" }));
  return v.games.sections.flatMap(x => x.cards.map(c => ({ ...c, section: x.heading }))).find(c => c.id === "ars-che")!;
};

describe("a Game from full time to claimable", () => {
  it("is Live while in play", () => {
    expect(card(snapWith("inplay", [pos({ id: "a", side: "YES" })])).chip.label).toMatch(/Live/);
  });

  it("waits for Polymarket at full time with no MarketResult, and offers no Claim", () => {
    const s = snapWith("fulltime", [pos({ id: "a", side: "YES" })]);
    expect(card(s).chip.label).toBe("Full time · awaiting Polymarket");
    expect(gameClaims(s)).toEqual([]);
  });

  it("stays waiting when only the API says resolved: claimable comes from the chain", () => {
    const s = snapWith("resolved", [pos({ id: "a", side: "YES" })]);
    expect(card(s).chip.label).toBe("Full time · awaiting Polymarket");
    expect(gameClaims(s)).toEqual([]);
  });

  it("flips to Claimable when the position's MarketResult appears", () => {
    const s = snapWith("fulltime", [pos({ id: "a", side: "YES" })], { [H1]: "yes" });
    expect(card(s)).toMatchObject({ chip: { label: "Claimable" }, section: "Ready to claim", claim: "Claim $10.00" });
    const row = gameClaims(s)[0];
    expect(row).toMatchObject({ value: "$10.00", action: { label: "Claim", kind: "claim", intent: { type: "claim-game", gameId: "ars-che" } } });
  });

  it("pays nothing, and says Clear, for a lost position", () => {
    const s = snapWith("fulltime", [pos({ id: "a", side: "YES" })], { [H1]: "no" });
    expect(screen(s).positions.next.find(r => r.key === "ars-che")).toMatchObject({ value: "$0.00", action: { label: "Clear", intent: { type: "claim-game" } } });
  });
});

describe("a Split result", () => {
  it("pays 50 cents a share to either side on the screen and in the claim", () => {
    for (const side of ["YES", "NO"] as const) {
      const s = snapWith("fulltime", [pos({ id: "a", side })], { [H1]: "split" });
      expect(gameClaims(s)[0]).toMatchObject({ value: "$5.00" });
      expect(card(s).claim).toBe("Claim $5.00");
    }
  });
  it("counts the 50 cents in the Games headline", () => {
    const s = snapWith("fulltime", [pos({ id: "a", side: "YES" })], { [H1]: "split" });
    expect((screen(s).header as { games: { value: string } }).games.value).toBe("$5.00");
  });
});

describe("other football markets held through Jupiter", () => {
  const other = pos({ id: "o", side: "YES", kind: "other", result: undefined, label: "Over 2.5 goals", contracts: 4, cost: 2, otherPrice: 60, marketIdHash: H2 });

  it("shows on its Game with Sell, before the Game ends", () => {
    const s = snapWith("inplay", [other]);
    const row = screen(s).positions.next.find(r => r.key === "o")!;
    expect(row).toMatchObject({ title: "Over 2.5 goals", value: "$2.40", action: { label: "Sell", intent: { type: "sell-game-position", positionId: "o" } } });
  });

  it("can't be added to: the Game ticket offers only the three results", () => {
    const s = snapWith("inplay", [other]);
    const v = screen(s, initialUi({ tab: "games", detail: { kind: "game", id: "ars-che", mode: "buy" } }));
    const d = v.detail!;
    if (d.kind !== "game") throw new Error("x");
    expect(d.results!.map(r => r.label)).toEqual(["Arsenal", "Draw", "Chelsea"]);
    // Selling its row is open; there is no buy intent for it anywhere.
    expect(JSON.stringify(v)).not.toContain("Over 2.5 goals\",\"intent\":{\"type\":\"buy\"");
  });

  it("is claimed on its own result, beside a moneyline still waiting", () => {
    const s = snapWith("fulltime", [pos({ id: "a", side: "YES" }), other], { [H2]: "yes" });
    const v = screen(s);
    expect(gameClaims(s).map(r => r.value)).toEqual(["$4.00"]);
    // The moneyline has no result yet: it is listed, not claimable, and cannot be sold while awaiting.
    expect(v.positions.next.filter(r => !r.demo).map(r => r.key)).toContain("a");
  });
});

describe("a held Game stays until claimed", () => {
  it("keeps a Game from an earlier day in Ready to claim with its result", () => {
    const s = snapWith("resolved", [pos({ id: "a", side: "YES" })], { [H1]: "yes" }, s2 => {
      s2.slate = s2.slate.map(g => (g.id === "ars-che" ? { ...g, kickoffAt: s2.now - 3 * 86_400 } : g));
    });
    expect(card(s)).toMatchObject({ section: "Ready to claim", claim: "Claim $10.00" });
  });

  it("moves to Finished once the position is claimed", () => {
    const s = snapWith("resolved", [pos({ id: "a", side: "YES", claimed: true })], { [H1]: "yes" });
    expect(card(s).section).toBe("Finished");
    expect(gameClaims(s)).toEqual([]);
  });
});

describe("claiming below the Full tier", () => {
  it("leaves the Claim button off, since the proxy builds none, and points at the auto-claim", () => {
    for (const tweak of [(s: Snapshot) => (s.region = "readonly"), (s: Snapshot) => (s.wallet.ofac = true)]) {
      const s = snapWith("fulltime", [pos({ id: "a", side: "YES" })], { [H1]: "yes" }, tweak);
      expect(gameClaims(s)[0].action).toMatchObject({ label: "Claim", disabled: true, disabledReason: "Jupiter claims this for you within 24 hours" });
    }
  });
});

describe("auto-claim", () => {
  it("notes that Jupiter's keepers auto-claim a win within 24 hours, on a claimable Game", () => {
    const s = snapWith("fulltime", [pos({ id: "a", side: "YES" })], { [H1]: "yes" });
    const v = screen(s, initialUi({ tab: "games", detail: { kind: "game", id: "ars-che", mode: "buy" } }));
    if (v.detail?.kind !== "game") throw new Error("x");
    expect(v.detail.settled!.note).toBe("Jupiter's keepers auto-claim a win within 24 hours, so you never lose it by not signing.");
    expect(screen(s).positions.claimNote).toBe("Jupiter's keepers auto-claim a win within 24 hours, so you never lose it by not signing.");
  });
});
