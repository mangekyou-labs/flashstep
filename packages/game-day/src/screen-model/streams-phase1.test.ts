/** Phase 1 Stream markets on Predict: who settles, the one-time disclosure, and the Windows we offer. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi, type UiState } from "./index";
import { sceneSnapshot } from "./fixtures";

function detail(mut: (s: ReturnType<typeof sceneSnapshot>) => void, d: UiState["detail"]) {
  const snap = sceneSnapshot("live");
  mut(snap);
  const v = buildScreen(snap, initialUi({ detail: d }));
  if (v.kind !== "screen" || v.detail?.kind !== "market") throw new Error("no market detail");
  return v.detail;
}
const market = { kind: "market", id: "bonker-cap", mode: "buy" } as const;

describe("who settles a Stream market", () => {
  it("says the crank settles from Readings and names the resolver key", () => {
    const d = detail(() => {}, market);
    expect(d.settleLabel).toBe("Demo. Settled by our crank from Readings.");
    expect(d.resolver).toBe("Resolver key: 8Fq3…vN2k");
  });

  it("shows no resolver line for a market whose resolver is not known yet", () => {
    const d = detail(s => delete s.streams[0].markets[0].resolver, market);
    expect(d.resolver).toBeNull();
  });
});

describe("the Predict disclosure before the first Stream trade", () => {
  const first = (mut: (s: ReturnType<typeof sceneSnapshot>) => void, m = market) => detail(mut, m).ticket!;

  it("shows once, in place of the buy button, until the Trader has acknowledged it", () => {
    const t = first(s => (s.wallet.ackStream = false));
    expect(t.button).toMatchObject({ label: "I understand, continue", kind: "first-trade" });
    expect(t.disclosure?.title).toBe("Before your first Stream trade");
    expect(first(() => {}).disclosure).toBeNull();
  });

  it("says it is Predict, an unaudited demo on devnet, settled by our crank, and discloses the early-seed gap", () => {
    const text = first(s => (s.wallet.ackStream = false)).disclosure!.points.join("\n");
    expect(text).toContain("Predict");
    expect(text).toContain("Demo USDC has no value");
    expect(text).toContain("Our crank is the resolver");
    expect(text).toMatch(/Anyone can add liquidity before our crank seeds the market/);
  });
});

describe("Windows", () => {
  it("Up or down markets are 5 or 15 minutes only", () => {
    for (const scene of ["live", "new", "stale"] as const)
      for (const s of sceneSnapshot(scene).streams)
        for (const m of s.markets) if (m.template === "updown") expect([5, 15]).toContain(m.windowMin);
  });
});
