/** What the Trader sees for Above a market cap: the advisory Liquidity cap and a Template that isn't offered. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi } from "./index";
import { sceneSnapshot } from "./fixtures";

const view = (mutate: (s: ReturnType<typeof sceneSnapshot>) => void, ui = {}) => {
  const snap = sceneSnapshot("live");
  mutate(snap);
  const v = buildScreen(snap, initialUi(ui));
  if (v.kind !== "screen") throw new Error("blocked");
  return v;
};

describe("Above a market cap on the card", () => {
  it("calls the Liquidity cap advisory until phase 2", () => {
    const v = view(
      s => {
        s.streams.find(x => x.id === "bonker")!.markets.find(m => m.id === "bonker-cap")!.liquidityCapUsd = 360;
      },
      { tab: "streams", detail: { kind: "market", id: "bonker-cap", mode: "buy" } },
    );
    expect(v.detail).toMatchObject({
      liquidityCap: "Liquidity cap $360.00, advisory in the demo: nothing enforces it until the vault opens markets.",
    });
  });

  it("shows no cap line when the market has none", () => {
    const v = view(() => {}, { tab: "streams", detail: { kind: "market", id: "bonker-cap", mode: "buy" } });
    expect(v.detail).toMatchObject({ liquidityCap: null });
  });

  it("lists a Template that isn't offered, with its reason, on the Stream", () => {
    const v = view(
      s => {
        s.streams.find(x => x.id === "bonker")!.notOffered = [{ template: "mcap", reason: "liquidity" }];
      },
      { tab: "streams" },
    );
    expect(v.streams.stream!.unavailable).toEqual(["Above a market cap: Not enough liquidity"]);
  });

  it("says why a coin gets no market cap Template at all", () => {
    const v = view(
      s => {
        s.streams.find(x => x.id === "bonker")!.notOffered = [{ template: "mcap", reason: "ineligible" }];
      },
      { tab: "streams" },
    );
    expect(v.streams.stream!.unavailable).toEqual(["Above a market cap: not available for this coin"]);
  });

  it("has an empty list when everything is offered", () => {
    expect(view(() => {}, { tab: "streams" }).streams.stream!.unavailable).toEqual([]);
  });
});
