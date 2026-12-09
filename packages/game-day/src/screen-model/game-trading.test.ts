/** Real-money Game trading: region and wallet gates, the settlement label, the simulation caveat. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi, type UiState } from "./index";
import { sceneSnapshot } from "./fixtures";

type Snap = ReturnType<typeof sceneSnapshot>;
function game(mut: (s: Snap) => void = () => {}, ui: Partial<UiState> = {}) {
  const snap = sceneSnapshot("live");
  mut(snap);
  const v = buildScreen(snap, initialUi({ detail: { kind: "game", id: "ars-che", mode: "buy" }, ...ui }));
  if (v.kind !== "screen" || v.detail?.kind !== "game") throw new Error("no game detail");
  return { v, d: v.detail };
}

describe("a Game result in a restricted wallet", () => {
  it("says the wallet, not the region, when it is on the OFAC list, and keeps prices and positions", () => {
    const { v, d } = game(s => (s.wallet.ofac = true));
    expect(d.ticket!.button).toMatchObject({ label: "Games aren't available for this wallet", kind: "none", disabled: true });
    expect(d.regionNote).toBe("Games aren't available for this wallet. You can see prices, the score and positions you hold.");
    expect(v.banners).toContain("Games aren't available for this wallet. Streams still trade.");
  });

  it("keeps Demo Stream markets open for an OFAC hit and in the read-only tier", () => {
    const muts: ((s: Snap) => void)[] = [s => (s.wallet.ofac = true), s => (s.region = "readonly")];
    for (const mut of muts) {
      const snap = sceneSnapshot("live");
      mut(snap);
      const v = buildScreen(snap, initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } }));
      if (v.kind !== "screen" || v.detail?.kind !== "market") throw new Error("x");
      expect(v.detail.ticket!.button.kind).toBe("buy");
    }
  });

  it("offers no Sell on a held Game position below Full", () => {
    for (const mut of [(s: Snap) => (s.region = "readonly"), (s: Snap) => (s.wallet.ofac = true)]) {
      const snap = sceneSnapshot("live");
      mut(snap);
      const v = buildScreen(snap, initialUi({ tab: "positions" }));
      if (v.kind !== "screen") throw new Error("x");
      const rows = JSON.stringify(v.positions);
      expect(rows).not.toContain('"intent":{"type":"sell-game-position"');
    }
  });
});

describe("the Game ticket and its label", () => {
  it("says it is a Polymarket market via Jupiter, and gives the worst case in dollars", () => {
    const { d } = game();
    expect(d.settleLabel).toBe("Polymarket market via Jupiter (beta). Settled by Polymarket.");
    expect(d.whoSettles.title).toBe("Who settles this?");
    expect(d.whoSettles.body).toContain("Polymarket decides the result");
    expect(d.whoSettles.worstCase).toMatch(/^Worst case: you lose \$\d/);
  });

  it("states the worst case as what is held plus this ticket, matching Exposure", () => {
    const { d } = game();
    const held = sceneSnapshot("live").positions.filter(p => p.gameId === "ars-che").reduce((a, p) => a + p.cost, 0);
    expect(d.whoSettles.worstCase).toContain(`$${(held + 10).toFixed(2)}`);
  });

  it("tells the Trader the simulation covers only the deposit, and that the fill happens on Polymarket", () => {
    const t = game().d.ticket!;
    expect(t.warning).toContain("Real USDC");
    expect(t.rows.find(r => r.label === "What was checked")?.value).toBe("Only your deposit. The fill happens on Polymarket.");
  });
});
