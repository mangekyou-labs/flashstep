/**
 * The prototype's scenes as screen-model fixture tests. They assert the view (what the Trader
 * sees), never component internals. Expected figures are worked by hand from the fixtures in
 * fixtures.ts, not recomputed with the model's own helpers.
 */
import { describe, expect, it } from "vitest";
import { buildScreen, type ScreenView, initialUi, reduceUi, type UiState } from "./index";
import { NOW, sceneSnapshot, type Scene } from "./fixtures";

type Screen = Extract<ScreenView, { kind: "screen" }>;

function screen(scene: Scene, ui: Partial<UiState> = {}): Screen {
  const v = buildScreen(sceneSnapshot(scene), initialUi(ui));
  if (v.kind !== "screen") throw new Error(`scene ${scene} is blocked`);
  return v;
}

describe("scene: live", () => {
  it("waits for the signed-in Trader's balances before showing cash or offering funding", () => {
    const snap = sceneSnapshot("live");
    snap.liveDemoTrades = "configured";
    snap.wallet = { ...snap.wallet, usdc: null, demo: null, sol: null, balancesPending: true };
    const market = { kind: "market", id: "bonker-cap", mode: "buy" } as const;
    const game = { kind: "game", id: "ars-che", mode: "buy" } as const;
    const view = (detail: UiState["detail"]) => {
      const v = buildScreen(snap, initialUi({ detail }));
      if (v.kind !== "screen" || !v.detail?.ticket) throw new Error("no ticket");
      return { header: v.header, button: v.detail.ticket.button };
    };

    const pending = view(market);
    expect(pending.header).toMatchObject({ signedIn: true, balances: { usdc: "…", demo: "…" } });
    expect(pending.button).toMatchObject({ label: "Loading balances…", kind: "none", disabled: true });
    expect(view(game).button).toMatchObject({ kind: "none", disabled: true });

    snap.wallet = { ...snap.wallet, usdc: 240, demo: null, sol: 0.5, balancesPending: false };
    const unavailable = view(market);
    expect(unavailable.header).toMatchObject({ balances: { usdc: "$240.00", demo: "Unavailable" } });
    expect(unavailable.button).toMatchObject({ label: "Balances unavailable", kind: "none", disabled: true });
    expect(view(game).button).toMatchObject({ kind: "buy", disabled: false });

    snap.wallet = { ...snap.wallet, usdc: 240, demo: 2_000, sol: null };
    expect(view(game).button).toMatchObject({ label: "Balances unavailable", kind: "none", disabled: true });
    expect(view(market).button).toMatchObject({ kind: "buy", disabled: false });

    snap.wallet = { ...snap.wallet, usdc: 0, demo: 0, sol: 0 };
    const empty = view(market);
    expect(empty.header).toMatchObject({ balances: { usdc: "$0.00", demo: "$0.00" } });
    expect(empty.button).toMatchObject({ label: "Get demo USDC", kind: "faucet", disabled: false });
    expect(view(game).button).toMatchObject({ kind: "deposit", disabled: false });

    snap.wallet = { ...snap.wallet, usdc: 240, demo: 2_000, sol: 0.5 };
    const funded = view(market);
    expect(funded.header).toMatchObject({ balances: { usdc: "$240.00", demo: "$2,000.00" } });
    expect(funded.button).toMatchObject({ kind: "buy", disabled: false });
    expect(view(game).button).toMatchObject({ kind: "buy", disabled: false });
  });

  it("shows Games and Streams value separately in the header, never summed", () => {
    const v = screen("live");
    expect(v.header).toEqual({
      signedIn: true,
      games: { label: "in Games", value: "$136.70", pl: { text: "+$54.70", tone: "good" } },
      streams: { label: "in Streams", value: "$56.05", pl: { text: "+$7.50", tone: "good" }, tag: "Demo" },
      balances: { usdc: "$240.00", demo: "$100.00" },
    });
    // 136.70 + 56.05 would be a USDC + Demo USDC sum: it must appear nowhere.
    expect(JSON.stringify(v)).not.toContain("192.75");
  });

  it("puts settled positions under claim and the rest in settle order", () => {
    const p = screen("live").positions;
    expect(p.claim.map(r => r.key)).toEqual(["liv-new", "pnut2-thin"]);
    expect(p.claim[0]).toMatchObject({
      title: "Liverpool 2–1 Newcastle",
      sub: "1 position · Won",
      value: "$40.00",
      action: { label: "Claim", kind: "claim" },
    });
    // The Split market pays 50 cents a share: 20 shares, $10.00, from a $4.40 cost.
    expect(p.claim[1]).toMatchObject({ demo: true, value: "$10.00", pl: { text: "+$5.60", tone: "good" } });
    expect(p.next.map(r => r.key)).toEqual(["pnut2-cap", "p4", "wifhat-up", "bonker-cap", "p1", "p2", "p5"]);
    expect(p.next.map(r => r.dot)).toEqual(["soon", "soon", "soon", "idle", "idle", "idle", "idle"]);
  });

  it("shows prices in cents and amounts in dollars", () => {
    const p = screen("live").positions;
    const arsenal = p.next.find(r => r.key === "p1")!;
    expect(arsenal).toMatchObject({ title: "Arsenal to win", side: "YES", value: "$42.60", pl: { text: "+$15.60" } });
    expect(arsenal.sub).toBe("Arsenal 1–0 Chelsea · Live 61' · 71/18/11¢");
    const tile = screen("live", { tab: "games" }).games.sections.flatMap(s => s.cards).find(c => c.id === "ars-che")!;
    expect(tile.prices!.map(t => t.price)).toEqual(["71¢", "18¢", "11¢"]);
  });

  it("keeps Exposure in two lines and leaves Liquidity out", () => {
    const e = screen("live").positions.exposure;
    expect(e.real).toMatchObject({ ifSoldNow: "$136.70", mostWin: "+$54.00", mostLose: "-$51.00" });
    expect(e.demo).toMatchObject({ demo: true, ifSoldNow: "$56.05", mostWin: "+$50.85", mostLose: "-$44.15" });
  });

  it("orders the find-a-market rail: a traded coin's Stream, then Games (held excluded)", () => {
    const find = screen("live").positions.find;
    // The Trader holds $BONKER, so its next market leads. Followed: Arsenal (held, excluded), Premier League
    // (Liverpool and Villa are settled), Inter (held). Madrid is held too, so the rest come from the top
    // of the Slate by volume: PSG, Bayern, Barcelona.
    expect(find.map(f => f.key)).toEqual(["bonker-up", "psg-bvb", "bay-dor", "bar-atm"]);
    expect(find[0]).toMatchObject({ title: "$BONKER Up in 5 min", sub: "Opens in 74s · a coin you've traded · Demo", rail: true });
    expect(find[1]).toMatchObject({ title: "PSG v Dortmund", sub: "Top of the Slate by volume" });
  });

  it("lays the Games tab out by status: held and live, later, Claimable, Finished collapsed, then the rest", () => {
    const g = screen("live", { tab: "games" }).games;
    // Followed: Arsenal, Premier League, Inter. Held: Arsenal, Liverpool, Madrid, Inter.
    expect(g.sections.map(s => [s.heading, s.collapsed ?? false, s.cards.map(c => `${c.id}:${c.display}`)])).toEqual([
      ["Live now", false, ["ars-che:tile", "rma-sev:tile"]],
      ["Later today", false, ["int-mil:tile"]],
      ["Ready to claim", false, ["liv-new:tile"]],
      ["Finished", true, ["avl-whu:row"]],
      ["More on the Slate", true, ["bay-dor:row", "psg-bvb:row", "bar-atm:row"]],
    ]);
    const liv = g.sections[2].cards[0];
    expect(liv).toMatchObject({ chip: { label: "Claimable", tone: "win" }, claim: "Claim $40.00", held: true });
    // A settled Game shows the winning result and 0¢ on the others.
    expect(liv.prices!.map(t => [t.price, t.won])).toEqual([
      ["99¢", true],
      ["0¢", false],
      ["0¢", false],
    ]);
    expect(g.sections[0].cards[1].chip).toEqual({ label: "Full time · awaiting Polymarket", tone: "warn" });
    expect(g.sections[3].cards[0].prices).toBeNull(); // done Games show no prices
  });

  it("filters Games by league", () => {
    const g = screen("live", { tab: "games", league: "La Liga" }).games;
    expect(g.leagues.find(l => l.selected)!.label).toBe("La Liga");
    expect(g.sections.flatMap(s => s.cards.map(c => c.id))).toEqual(["rma-sev", "bar-atm"]);
  });

  it("lists Streams and their markets with state chips", () => {
    const s = screen("live", { tab: "streams", streamId: "pnut2" }).streams;
    expect(s.tabs.map(t => [t.coin, t.held, t.selected])).toEqual([
      ["$BONKER", true, false],
      ["$WIFHAT", true, false],
      ["$PNUT2", true, true],
    ]);
    const [cap, thin] = s.stream!.markets;
    expect(cap.state).toEqual({ label: "Closed, reading 4 of 6 Samples", tone: "ink" });
    expect(cap.chance).toBe("63¢");
    expect(thin.state).toEqual({ label: "Split, 50¢ a share", tone: "ink" });
    expect(thin.note).toBe("Too few Samples, so every share pays 50¢.");
    expect(thin.position!.action).toEqual({ label: "Claim", intent: { type: "claim-market", marketId: "pnut2-thin" } });
    const bonker = screen("live", { tab: "streams" }).streams.stream!;
    expect(bonker.holdNote).toBe("Streamer holds 4.2% of supply. Above-cap markets open as a pair, never one side.");
    expect(bonker.markets[0].buttons!.map(b => b.label)).toEqual(["Yes 41¢", "No 59¢"]);
    expect(bonker.markets[1].state).toEqual({ label: "Opens in 74s", tone: "ink" });
    expect(bonker.markets[1].buttons).toBeNull();
  });

  it("shows a What if without touching Streams", () => {
    const ui = reduceUi(reduceUi(initialUi(), { type: "what-if", gameId: "ars-che", result: "away" }), {
      type: "panel",
      panel: "details",
    });
    const p = screen("live", ui).positions;
    // Arsenal YES (60 contracts, was $42.60) loses; the Over 2.5 position is not a result market.
    expect(p.exposure.whatIfText).toBe(
      "If those results happen, your Games are worth $94.10 (-$42.60 vs now). Streams don't change.",
    );
    expect(p.exposure.real).toMatchObject({ ifSoldNow: "$94.10", mostWin: "+$21.00", mostLose: "-$24.00" });
    expect(p.exposure.demo!.ifSoldNow).toBe("$56.05");
    expect(p.whatIfGames.map(g => g.gameId)).toEqual(["ars-che", "int-mil"]);
    expect(p.whatIfGames[0].options.map(o => [o.label, o.selected])).toEqual([
      ["Arsenal", false],
      ["Draw", false],
      ["Chelsea", true],
    ]);
  });
});

describe("scene: new", () => {
  it("is signed out with nothing held and a rail to start from", () => {
    const v = screen("new");
    expect(v.header).toEqual({ signedIn: false, title: "Game day" });
    expect(v.positions.claim).toEqual([]);
    expect(v.positions.next).toEqual([]);
    expect(v.positions.emptyText).toBe("Nothing held yet. Pick a market below.");
    expect(v.positions.find.map(f => f.key)).toEqual([
      "ars-che",
      "psg-bvb",
      "bay-dor",
      "bar-atm",
      "int-mil",
      "bonker-cap",
      "bonker-up",
      "wifhat-up",
    ]);
    expect(v.positions.exposure.real.ifSoldNow).toBe("$0.00");
  });

  it("offers a Follow nudge only once the Trader has three Follows and is signed out", () => {
    const snap = { ...sceneSnapshot("new"), follows: ["Arsenal", "Inter", "La Liga"] };
    const v = buildScreen(snap, initialUi());
    expect(v.kind === "screen" && v.followNudge).toBe("Sign in to keep your Follows on every device.");
    expect(v.kind === "screen" && v.banners).toEqual([]); // a nudge is not a warning
    const dismissed = buildScreen(snap, initialUi({ nudgeDismissed: true }));
    expect(dismissed.kind === "screen" && dismissed.followNudge).toBeNull();
    expect(screen("new").followNudge).toBeNull();
  });

  it("asks a signed-out Trader to sign in before trading", () => {
    const d = screen("new", { detail: { kind: "game", id: "ars-che", mode: "buy" } }).detail!;
    expect(d.kind === "game" && d.ticket!.button).toMatchObject({ label: "Sign in to trade", kind: "sign-in" });
  });
});

describe("scene: stale", () => {
  it("warns that Game prices are delayed and greys the stale Game", () => {
    const v = screen("stale", { tab: "games" });
    expect(v.banners).toEqual(["Game prices delayed."]);
    const ars = v.games.sections.flatMap(s => s.cards).find(c => c.id === "ars-che")!;
    expect(ars.dimmed).toBe(true);
    const row = screen("stale").positions.next.find(r => r.key === "p1")!;
    expect(row.sub).toBe("Arsenal 1–0 Chelsea · Live 61' · 71/18/11¢ · price as of 0:12");
    expect(row.action).toMatchObject({ label: "Sell", disabled: false });
  });

  it("blocks buying and selling a Game once its price is over 30 s old", () => {
    const snap = sceneSnapshot("stale");
    snap.slate = snap.slate.map(g => ({ ...g, pricesAt: NOW - 31 }));
    const v = buildScreen(snap, initialUi({ detail: { kind: "game", id: "ars-che", mode: "buy" } }));
    if (v.kind !== "screen") throw new Error("blocked");
    expect(v.positions.next.find(r => r.key === "p1")!.action).toMatchObject({
      disabled: true,
      disabledReason: "Price too old to sell",
    });
    const d = v.detail!;
    expect(d.kind === "game" && d.ticket!.button).toMatchObject({
      label: "Price is 31s old, waiting for Jupiter",
      disabled: true,
    });
  });
});

describe("scene: crank-late", () => {
  it("flags markets past their lookback with no result and names the delay", () => {
    const v = screen("crank-late", { tab: "streams", streamId: "pnut2" });
    expect(v.banners).toEqual(["Crank delayed. 2 markets waiting for a result."]);
    const [cap, thin] = v.streams.stream!.markets;
    expect(cap.state).toEqual({ label: "Late by 11:18", tone: "warn" });
    expect(thin.state).toEqual({ label: "Late by 11:40", tone: "warn" });
  });

  it("is not Late before 10 minutes past the lookback", () => {
    const snap = sceneSnapshot("crank-late");
    snap.now = NOW + 500;
    const v = buildScreen(snap, initialUi({ tab: "streams", streamId: "pnut2" }));
    if (v.kind !== "screen") throw new Error("blocked");
    expect(v.banners).toEqual([]);
    expect(v.streams.stream!.markets[0].state.label).toBe("Resolving");
  });
});

describe("scene: readonly", () => {
  it("keeps Games view-only and Streams tradable", () => {
    const g = screen("readonly", { detail: { kind: "game", id: "ars-che", mode: "buy" } });
    expect(g.banners).toEqual(["Games are read-only in your region. Streams still trade."]);
    const gd = g.detail!;
    expect(gd.kind === "game" && gd.ticket!.button).toMatchObject({
      label: "Games aren't available in your region",
      disabled: true,
      note: "You can still see prices, the score and any position you hold.",
    });
    expect(gd.kind === "game" && gd.regionNote).toBe(
      "Games are read-only in your region. You can see prices, the score and positions you hold.",
    );
    const m = screen("readonly", { detail: { kind: "market", id: "bonker-cap", mode: "buy" } }).detail!;
    expect(m.kind === "market" && m.ticket!.button).toMatchObject({ label: "Buy YES · $5.00", disabled: false });
  });
});

describe("scene: blocked", () => {
  it("shows only the region notice", () => {
    const v = buildScreen(sceneSnapshot("blocked"), initialUi());
    expect(v).toEqual({
      kind: "blocked",
      title: "Not available in your region",
      body: "We can't offer this service where you are. This follows sanctions rules and isn't a judgement about you.",
    });
  });
});

describe("scene: no-devnet", () => {
  it("stops a wallet that can't use devnet from trading Demo markets, but not Games", () => {
    const m = screen("no-devnet", { detail: { kind: "market", id: "bonker-cap", mode: "buy" } }).detail!;
    expect(m.kind === "market" && m.ticket!.button).toMatchObject({
      label: "Your wallet doesn't support the demo network",
      disabled: true,
      note: "Sign in with email to use the embedded wallet.",
    });
    const g = screen("no-devnet", { detail: { kind: "game", id: "ars-che", mode: "buy" } }).detail!;
    expect(g.kind === "game" && g.ticket!.button).toMatchObject({ label: "Buy YES · $10.00", kind: "buy" });
  });
});

describe("detail panel and trade preview", () => {
  it("previews a Game buy in cents and dollars, with the least the Trader will accept", () => {
    const d = screen("live", { detail: { kind: "game", id: "ars-che", mode: "buy" } }).detail!;
    if (d.kind !== "game") throw new Error("expected game");
    expect(d.title).toBe("Arsenal v Chelsea");
    expect(d.settleLabel).toBe("Polymarket market via Jupiter (beta). Settled by Polymarket.");
    expect(d.results!.map(r => [r.label, r.price, r.selected])).toEqual([
      ["Arsenal", "71¢", true],
      ["Draw", "18¢", false],
      ["Chelsea", "11¢", false],
    ]);
    expect(d.ticket).toMatchObject({
      title: "Buy Arsenal YES at 71¢",
      currency: "USDC",
      amountText: "10",
      warning: "Real USDC. You can lose all of it.",
      button: { label: "Buy YES · $10.00", kind: "buy", disabled: false },
    });
    expect(d.ticket!.rows).toEqual([
      { label: "You get about", value: "14.1 contracts" },
      { label: "Average price", value: "71¢ (0.1¢ above the quote)" },
      { label: "Least you'll accept", value: "13.8 contracts" },
      { label: "If Arsenal wins", value: "$14.07 (+$4.07)" },
      { label: "If it loses", value: "-$10.00" },
      { label: "Network fee", value: "about 0.00001 SOL, you pay" },
      { label: "What was checked", value: "Only your deposit. The fill happens on Polymarket." },
    ]);
  });

  it("previews a Stream buy with the 2% fee, in Demo USDC", () => {
    const d = screen("live", { detail: { kind: "market", id: "bonker-cap", mode: "buy" } }).detail!;
    if (d.kind !== "market") throw new Error("expected market");
    expect(d.ticket).toMatchObject({
      title: "Buy YES at 41¢",
      currency: "Demo USDC",
      amountText: "5",
      warning: null,
      button: { label: "Buy YES · $5.00", kind: "buy" },
    });
    expect(d.ticket!.rows).toContainEqual({ label: "Fee 2%", value: "$0.10" });
    expect(d.ticket!.rows).toContainEqual({ label: "You get about", value: "11.6 shares" });
    expect(d.ticket!.rows).toContainEqual({ label: "Least you'll accept", value: "11.4 shares" });
  });

  it("walks the buy-button states: faucet, deposit, first trade, minimum", () => {
    const base = (mut: (s: ReturnType<typeof sceneSnapshot>) => void, detail: UiState["detail"], amountText?: string) => {
      const snap = sceneSnapshot("live");
      mut(snap);
      const v = buildScreen(snap, initialUi({ detail, amountText: amountText ?? null }));
      if (v.kind !== "screen" || !v.detail?.ticket) throw new Error("no ticket");
      return v.detail.ticket.button;
    };
    const market = { kind: "market", id: "bonker-cap", mode: "buy" } as const;
    const game = { kind: "game", id: "ars-che", mode: "buy" } as const;
    expect(base(s => (s.wallet.demo = 2), market)).toMatchObject({ label: "Get demo USDC", kind: "faucet" });
    expect(base(s => (s.wallet.usdc = 3), game)).toMatchObject({ label: "Add USDC to trade Games", kind: "deposit" });
    expect(base(s => (s.wallet.sol = 0.001), game)).toMatchObject({ kind: "deposit" });
    expect(base(s => (s.wallet.ackGame = false), game)).toMatchObject({ label: "Continue", kind: "first-trade" });
    expect(base(() => {}, game, "4")).toMatchObject({ label: "Minimum $5.00", disabled: true });
    expect(base(s => (s.wallet.demo = 1000), market, "250")).toMatchObject({ disabled: true }); // 10-90c limit
  });

  it("lets a Trader with only Demo USDC place sponsored Stream trades", () => {
    const snap = sceneSnapshot("live");
    snap.liveDemoTrades = "configured";
    snap.wallet.sol = 0;
    const detail = { kind: "market", id: "bonker-cap", mode: "buy" } as const;
    const v = buildScreen(snap, initialUi({ detail }));
    if (v.kind !== "screen" || !v.detail?.ticket) throw new Error("no ticket");
    expect(v.detail.ticket.button).toMatchObject({ kind: "buy", disabled: false });
    expect(v.detail.ticket.rows).toContainEqual({ label: "Network fee", value: "Sponsored in the demo" });
  });

  it("keeps a trade's step on its own market, then its result until the Trader starts the next order", () => {
    const at = (id: string, ui: UiState) => {
      const v = buildScreen(sceneSnapshot("live"), { ...ui, detail: { kind: "market", id, mode: "buy" } });
      return v.kind === "screen" && v.detail?.kind === "market" ? v.detail.trade : undefined;
    };
    const set = (ui: UiState, state: "running" | "done", text: string) => reduceUi(ui, { type: "trade", trade: { marketId: "bonker-cap", state, text, market: "trading" } });
    const running = set(initialUi(), "running", "Signing…");
    expect(at("bonker-cap", running)).toEqual({ state: "running", text: "Signing…" });
    expect(at("bonker-up", running)).toBeNull();
    expect(at("bonker-cap", reduceUi(running, { type: "amount", text: "7" }))).not.toBeNull();
    const done = set(running, "done", "Demo buy confirmed.");
    expect(at("bonker-cap", done)).toEqual({ state: "done", text: "Demo buy confirmed." });
    expect(at("bonker-cap", reduceUi(done, { type: "amount", text: "7" }))).toBeNull();
  });

  it("shows that fee sponsorship is unavailable when the demo sponsor is missing", () => {
    const snap = sceneSnapshot("live");
    snap.liveDemoTrades = "sponsor-unavailable";
    const detail = { kind: "market", id: "bonker-cap", mode: "buy" } as const;
    const v = buildScreen(snap, initialUi({ detail }));
    if (v.kind !== "screen" || !v.detail?.ticket) throw new Error("no ticket");
    expect(v.detail.ticket.button).toMatchObject({ label: "Demo fee sponsorship unavailable", disabled: true });
  });

  it("closes trading on a closed market and a Game awaiting its result", () => {
    const m = screen("live", { detail: { kind: "market", id: "pnut2-cap", mode: "buy" } }).detail!;
    expect(m.kind === "market" && m.ticket).toBeNull();
    expect(m.kind === "market" && m.note).toBe("Closed. Our crank is recording the closing Reading: 4 of 6 Samples.");
    const g = screen("live", { detail: { kind: "game", id: "rma-sev", mode: "buy" } }).detail!;
    expect(g.kind === "game" && g.ticket).toBeNull();
  });

  it("offers a sell at the position's mark value", () => {
    const d = screen("live", {
      detail: { kind: "game", id: "ars-che", result: "home", side: "YES", mode: "sell" },
    }).detail!;
    expect(d.kind === "game" && d.ticket!.button).toMatchObject({ label: "Sell for about $42.60", kind: "sell" });
  });

  it("claims a settled Game from its detail", () => {
    const d = screen("live", { detail: { kind: "game", id: "liv-new", mode: "buy" } }).detail!;
    expect(d.kind === "game" && d.settled).toEqual({ text: "Result: Liverpool.", claim: "Claim $40.00", note: expect.stringContaining("auto-claim") });
  });

  it("shows Liquidity on the market and in its own panel, outside Exposure", () => {
    const d = screen("live", { detail: { kind: "market", id: "wifhat-up", mode: "buy" } }).detail!;
    expect(d.kind === "market" && d.liquidity).toBe(
      "Your liquidity: $50.00 seeded, 62% of this market's pool. Returned when the market settles. Not part of Exposure.",
    );
    const p = screen("live", { panel: "liquidity" }).positions;
    expect(p.liquidity).toEqual([
      {
        key: "wifhat-up",
        title: "$WIFHAT Up in 15 min",
        sub: "62% of the pool, you seeded $50.00",
        state: "locked",
        open: { kind: "market", id: "wifhat-up" },
      },
    ]);
  });
});

describe("ui reducer", () => {
  it("switches tabs, toggles What if picks and closes the detail", () => {
    let ui = initialUi();
    ui = reduceUi(ui, { type: "tab", tab: "games" });
    expect(ui.tab).toBe("games");
    ui = reduceUi(ui, { type: "what-if", gameId: "g", result: "home" });
    ui = reduceUi(ui, { type: "what-if", gameId: "g", result: "home" });
    expect(ui.whatIf.g).toBeUndefined();
    ui = reduceUi(ui, { type: "open-game", id: "ars-che" });
    expect(ui.detail).toMatchObject({ kind: "game", id: "ars-che", mode: "buy" });
    expect(reduceUi(ui, { type: "close-detail" }).detail).toBeNull();
    expect(reduceUi(ui, { type: "amount", text: "1x2.5y" }).amountText).toBe("12.5");
  });
});

describe("Slate staleness on the Games tab", () => {
  const cards = (v: Screen) => v.games.sections.flatMap(s => s.cards);
  const live = (pricesAt: number, extra: object = {}) => {
    const snap = sceneSnapshot("live");
    snap.positions = [];
    snap.slate = snap.slate.map(g => (g.id === "ars-che" ? { ...g, pricesAt, ...extra } : g));
    const v = buildScreen(snap, initialUi({ tab: "games" }));
    if (v.kind !== "screen") throw new Error("blocked");
    return v;
  };

  it("keeps a live price normal up to twice its 5 s target, then greys it with its age", () => {
    const ok = cards(live(NOW - 10)).find(c => c.id === "ars-che")!;
    expect(ok).toMatchObject({ dimmed: false, priceNote: null });
    const late = cards(live(NOW - 14)).find(c => c.id === "ars-che")!;
    expect(late).toMatchObject({ dimmed: true, priceNote: "as of 0:14" });
  });

  it("gives an upcoming Game's 30 s target twice the time before it greys", () => {
    const snap = sceneSnapshot("new");
    snap.slate = snap.slate.map(g => ({ ...g, pricesTarget: 30, pricesAt: NOW - 55 }));
    const a = buildScreen(snap, initialUi({ tab: "games" }));
    if (a.kind !== "screen") throw new Error("blocked");
    expect(cards(a).every(c => !c.dimmed)).toBe(true);
    snap.slate = snap.slate.map(g => ({ ...g, pricesAt: NOW - 61 }));
    const b = buildScreen(snap, initialUi({ tab: "games" }));
    if (b.kind !== "screen") throw new Error("blocked");
    expect(cards(b).some(c => c.priceNote === "as of 1:01")).toBe(true);
  });

  it("says Scores delayed apart from Game prices delayed", () => {
    const v = live(NOW - 1, { scoresAt: NOW - 11 });
    expect(v.banners).toEqual(["Scores delayed."]);
    expect(live(NOW - 14, { scoresAt: NOW - 1 }).banners).toEqual(["Game prices delayed."]);
    expect(live(NOW - 14, { scoresAt: NOW - 14 }).banners).toEqual(["Game prices delayed.", "Scores delayed."]);
  });

  it("labels every score with where it comes from, and shows none before kickoff", () => {
    const v = live(NOW - 1);
    const all = cards(v);
    expect(all.find(c => c.id === "ars-che")!.scoreNote).toBe("Score via Jupiter from Polymarket, may be delayed");
    expect(all.filter(c => c.mid === "v").every(c => c.scoreNote === null)).toBe(true);
  });

  it("builds the league chips from the Slate, known leagues first", () => {
    const snap = sceneSnapshot("live");
    snap.slate = snap.slate.map((g, i) => (i === 0 ? { ...g, league: "Eredivisie" } : g));
    const v = buildScreen(snap, initialUi({ tab: "games" }));
    if (v.kind !== "screen") throw new Error("blocked");
    const labels = v.games.leagues.map(l => l.label);
    expect(labels[0]).toBe("All");
    expect(labels.at(-1)).toBe("Eredivisie");
  });
});
