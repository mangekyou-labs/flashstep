/** Exposure on the Positions tab, per currency. Expected figures are worked by hand. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi } from "./index";
import { sceneSnapshot } from "./fixtures";

function positions(mutate: (s: ReturnType<typeof sceneSnapshot>) => void) {
  const snap = sceneSnapshot("live");
  mutate(snap);
  const v = buildScreen(snap, initialUi());
  if (v.kind !== "screen") throw new Error("blocked");
  return v.positions;
}

describe("Exposure", () => {
  it("counts a settled Game Split at 50 cents a share", () => {
    const p = positions(s => {
      s.positions = [{ id: "x", gameId: "ars-che", label: "Arsenal to win", kind: "result", result: "home", side: "YES", contracts: 40, cost: 28, marketIdHash: "h1" }];
      s.marketResults = { h1: "split" };
      s.streams = [];
    });
    // 40 shares x 50c = $20.00 claimable; nothing left to win or lose on a settled position.
    expect(p.exposure.real).toMatchObject({ ifSoldNow: "$20.00", mostWin: "$0.00", mostLose: "$0.00" });
    expect(p.claim[0]).toMatchObject({ value: "$20.00", pl: { text: "-$8.00", tone: "bad" } });
  });

  it("counts a settled Stream Split at 50 cents a share in Demo USDC only", () => {
    const p = positions(s => {
      s.positions = [];
      s.streams = s.streams.filter(x => x.id === "pnut2");
    });
    expect(p.exposure.real.ifSoldNow).toBe("$0.00");
    // pnut2-thin: 20 Split shares = $10.00; pnut2-cap is still unsettled and adds its own value.
    expect(p.claim[0]).toMatchObject({ demo: true, value: "$10.00" });
    expect(p.exposure.demo!.demo).toBe(true);
  });

  it("leaves Liquidity out of both lines", () => {
    const withLiq = positions(() => {});
    const without = positions(s => {
      for (const st of s.streams) for (const m of st.markets) delete m.liquidity;
    });
    expect(withLiq.liquidity.length).toBeGreaterThan(0);
    expect(without.liquidity).toEqual([]);
    expect(withLiq.exposure).toEqual(without.exposure);
  });

  it("keeps real and Demo USDC as two lines that are never added", () => {
    const p = positions(() => {});
    expect(p.exposure.real.title).toBe("USDC · Games");
    expect(p.exposure.demo!.title).toBe("Demo USDC · Streams");
    expect(JSON.stringify(p)).not.toContain("192.75");
  });
});
