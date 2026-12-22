/** Smoke test: every scene and tab renders from its view without throwing. Logic is tested on the screen model, not here. */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SCENES, buildScreen, initialUi, sceneSnapshot, type UiState } from "~/screen-model";
import { GameDayScreen } from "./GameDayScreen";

const html = (scene: (typeof SCENES)[number], ui = initialUi()) =>
  renderToString(<GameDayScreen view={buildScreen(sceneSnapshot(scene), ui)} dispatch={() => {}} toast={null} />);

describe("GameDayScreen", () => {
  it.each(SCENES)("renders the %s scene on every tab", scene => {
    for (const tab of ["positions", "games", "streams"] as const) expect(html(scene, initialUi({ tab }))).toBeTruthy();
  });

  it("renders the header, both currencies apart, and prices in cents", () => {
    const out = html("live");
    expect(out).toContain("$136.70");
    expect(out).toContain("$56.05");
    expect(out).toContain("Demo");
    expect(html("live", initialUi({ tab: "games" }))).toContain("71¢");
  });

  it("renders pending balances and a disabled Stream buy action for a signed-in Trader", () => {
    const snap = sceneSnapshot("live");
    snap.wallet = { ...snap.wallet, usdc: null, demo: null, sol: null, balancesPending: true };
    const ui = initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } });
    const out = renderToString(<GameDayScreen view={buildScreen(snap, ui)} dispatch={() => {}} toast={null} />);
    expect(out).toContain("USDC …");
    expect(out).not.toContain("Demo $0.00");
    expect(out).toMatch(/<button[^>]* disabled=""[^>]*>Loading balances…<\/button>/);
  });

  it("renders the detail panels", () => {
    expect(html("live", initialUi({ detail: { kind: "game", id: "ars-che", mode: "buy" } }))).toContain("Buy YES · $10.00");
    expect(html("live", initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } }))).toContain("Buy YES · $5.00");
  });

  it("offers sharing from Game and Stream market details", () => {
    expect(html("live", initialUi({ detail: { kind: "game", id: "ars-che", mode: "buy" } }))).toContain(">Share</button>");
    expect(html("live", initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } }))).toContain(">Share</button>");
  });

  it("shows the shared card above the visitor's own Game detail", () => {
    const view = buildScreen(sceneSnapshot("new"), initialUi({ detail: { kind: "game", id: "ars-che", mode: "buy" } }));
    const out = renderToString(<GameDayScreen view={view} dispatch={() => {}} toast={null} shared={{ kind: "game", id: "ars-che", card: { kind: "game", home: "Arsenal", away: "Chelsea", result: "home", side: "NO", entry: 30, now: 45 } }} />);
    expect(out).toContain("Return +50%.");
    expect(out.indexOf('aria-label="Shared card"')).toBeLessThan(out.indexOf('aria-label="Result"'));
    expect(out).toContain("Sign in to trade");
  });

  it("renders the resolver key and the Predict disclosure on a Stream market", () => {
    const out = html("new", initialUi({ detail: { kind: "market", id: "bonker-up", mode: "buy" } }));
    expect(out).toContain("Resolver key: 8Fq3…vN2k");
    const snap = sceneSnapshot("live");
    snap.wallet.ackStream = false;
    const first = renderToString(<GameDayScreen view={buildScreen(snap, initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } }))} dispatch={() => {}} toast={null} />);
    expect(first).toContain("Before your first Stream trade");
    expect(first).toContain("Anyone can add liquidity before our crank seeds the market");
  });

  it("shows a running trade on its button, which can't be tapped twice, then the result", () => {
    const ticket = (state: "running" | "done" | "failed", text: string) =>
      html("live", initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" }, trade: { marketId: "bonker-cap", state, text, market: "trading" } }));
    const running = ticket("running", "Signing…");
    expect(running).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"[^>]*>.*?Signing…<\/button>/);
    expect(running).not.toContain("Buy YES · $5.00");
    const failed = ticket("failed", "Nothing was sent.");
    expect(failed).toContain("Nothing was sent.");
    expect(failed).toContain("Buy YES · $5.00");
  });

  it("shows a pair redemption as every other trade: its amount, its step with a spinner, then its result", () => {
    const at = (trade: UiState["trade"], shares: [number, number] = [10.451584, 10.057135]) => {
      const snap = { ...sceneSnapshot("live"), liveDemoTrades: "configured" as const };
      const m = snap.streams.flatMap(s => s.markets).find(x => x.id === "bonker-cap")!;
      Object.assign(m, { position: undefined, positions: [{ side: "YES", shares: shares[0], cost: null }, { side: "NO", shares: shares[1], cost: null }].filter(p => p.shares > 0) });
      const view = buildScreen({ ...snap, now: m.closesAt + m.lookbackSecs }, initialUi({ detail: { kind: "market", id: m.id, mode: "buy" }, trade }));
      return renderToString(<GameDayScreen view={view} dispatch={() => {}} toast={null} />);
    };
    const trade = (state: "running" | "done", text: string) => ({ marketId: "bonker-cap", state, text, market: "closed" as const });
    expect(at(null)).toContain("Redeem 10.06 pairs for $10.06</button>");
    expect(at(null)).toContain("0.39 YES left over");
    expect(at(trade("running", "Signing…"))).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"[^>]*>.*?animate-spin.*?Signing…<\/button>/);
    // The balances can refresh before the trade is reported as done, which takes the button away. The step must still show.
    expect(at(trade("running", "Confirming on Devnet…"), [0.394449, 0])).toMatch(/animate-spin.*?Confirming on Devnet…/);
    expect(at(trade("done", "Demo redemption confirmed: 10.06 pairs for $10.06."), [0.394449, 0])).toContain("Demo redemption confirmed: 10.06 pairs for $10.06.");
  });

  it("renders the first screen for a new Trader: top Games, Team search, league row, live Streams", () => {
    const out = html("new");
    expect(out).toContain("Search Teams");
    expect(out).toContain("Top Games today");
    expect(out).toContain("Live Streams");
    expect(out).toContain("$BONKER");
    expect(html("live")).not.toContain("Live Streams");
  });

  it("renders held Games as tiles and followed ones as rows, with the sign-in nudge dismissible", () => {
    const snap = { ...sceneSnapshot("live"), follows: ["Arsenal", "Inter", "La Liga", "Bayern"] };
    const out = renderToString(<GameDayScreen view={buildScreen({ ...snap, wallet: { ...snap.wallet, signedIn: false } }, initialUi({ tab: "games" }))} dispatch={() => {}} toast={null} />);
    expect(out).toContain("Sign in to keep your Follows on every device.");
    expect(out).toContain("Dismiss");
    expect(out).toContain("Bayern 0–0 Dortmund");
  });

  it("renders only the notice when blocked", () => {
    expect(html("blocked")).toContain("Not available in your region");
  });
});

describe("the report on a Split", () => {
  it("renders the Reading links, the top-up and the Check button", () => {
    const html = renderToString(
      <GameDayScreen view={buildScreen(sceneSnapshot("live"), initialUi({ tab: "streams", detail: { kind: "market", id: "pnut2-thin", mode: "buy" } }))} dispatch={() => {}} toast={null} />,
    );
    expect(html).toContain("Split: too few Samples");
    expect(html).toContain("Top-up snapshot at slot 412,000,100");
    expect(html).toContain(">Check</button>");
    expect(html).toContain("pair redemption");
  });
});

describe("the fork preview", () => {
  it("renders one set of Trader totals and keeps the LP vault in its own card", () => {
    const exposure = html("fork", initialUi({ panel: "details" }));
    expect(exposure).toContain("$192.75");
    expect(exposure).toContain("USDC $340.00");
    expect(exposure).not.toContain("Demo USDC");
    expect(exposure).not.toContain("Last-epoch value");

    const liquidity = html("fork", initialUi({ panel: "liquidity" }));
    for (const label of ["Shares", "Last-epoch value", "Estimated value now", "Fees today", "Amount at risk"]) {
      expect(liquidity).toContain(label);
    }
    expect(liquidity).toContain("executes after today");
    expect(liquidity).not.toContain("If sold now");
  });

  it("displays Reading settlement and keeps the real-money gate closed", () => {
    const settled = html("fork", initialUi({ tab: "streams", detail: { kind: "market", id: "pnut2-thin", mode: "buy" } }));
    expect(settled).toContain("Settled by Reading");
    expect(settled).toContain("End Reading");
    expect(settled).not.toContain(">Check</button>");
    expect(settled).not.toContain("Top-up");

    const trade = html("fork", initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } }));
    expect(trade).toContain("Fee 5%");
    expect(trade).toContain("Paid in USDC through Kora");
    expect(trade).toContain("Stream trading unavailable");
    expect(trade).not.toContain("SOL rent");
  });
});
