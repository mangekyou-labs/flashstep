import { describe, expect, it } from "vitest";
import { firstTradeSheet, routeIntent } from "./sheets";

const out = { signedIn: false };
const inn = { signedIn: true };

describe("routeIntent: sign-in is asked only at the first trade, faucet or claim", () => {
  it("opens the Sign in sheet for the sign-in intent and for the actions that need an account", () => {
    for (const type of ["sign-in", "faucet", "claim-game", "claim-market", "redeem-pairs", "first-trade", "buy", "sell", "deposit"] as const)
      expect(routeIntent({ type } as never, out)).toEqual({ do: "open", sheet: "sign-in" });
  });
  it("never asks to sign in for browsing: Follows, About, tabs", () => {
    expect(routeIntent({ type: "toggle-follow", name: "x" }, out)).toEqual({ do: "run" });
    expect(routeIntent({ type: "about" }, out)).toEqual({ do: "run" });
  });
  it("once signed in, deposit and first-trade open their own sheet and the rest run", () => {
    expect(routeIntent({ type: "deposit" }, inn)).toEqual({ do: "open", sheet: "deposit" });
    expect(routeIntent({ type: "first-trade" }, inn)).toEqual({ do: "open", sheet: "first-trade" });
    expect(routeIntent({ type: "faucet" }, inn)).toEqual({ do: "run" });
    expect(routeIntent({ type: "buy", target: { kind: "game", id: "g" }, amount: 5 }, inn)).toEqual({ do: "run" });
    expect(routeIntent({ type: "sign-in" }, inn)).toEqual({ do: "run" });
  });
});

describe("firstTradeSheet", () => {
  it("is one sheet per kind with the disclosure and one acknowledgement", () => {
    const s = firstTradeSheet("stream");
    expect(s.title).toBe("Before your first trade");
    expect(s.ack).toBe("stream");
    expect(s.lines.join(" ")).toMatch(/demo/i);
    expect(s.confirm).toBe("I understand, continue");
    const g = firstTradeSheet("game");
    expect(g.ack).toBe("game");
    expect(g.lines.join(" ")).toMatch(/Real USDC\. You can lose all of it/);
    expect(g.confirm).toBe("Continue");
  });
});
