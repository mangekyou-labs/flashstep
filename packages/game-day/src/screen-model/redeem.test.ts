/** Pair redemption on a market nobody resolved, and the result message that must not outlive it. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi, reduceUi, tradeOutdated, type Snapshot, type StreamMarketSource, type UiState } from "./index";
import { sceneSnapshot } from "./fixtures";

const ID = "bonker-cap";
const both = (yes: number, no: number): StreamMarketSource["positions"] => [{ side: "YES", shares: yes, cost: null }, { side: "NO", shares: no, cost: null }];

/** The market as the live app reads it, `after` seconds past its end pin. */
function snapshot(after: number, over: Partial<StreamMarketSource> = {}, snapOver: Partial<Snapshot> = {}): Snapshot {
  const snap = { ...sceneSnapshot("live"), liveDemoTrades: "configured" as const, ...snapOver };
  const m = snap.streams.flatMap(s => s.markets).find(x => x.id === ID)!;
  Object.assign(m, { position: undefined, positions: both(10.451584, 10.057135), ...over });
  return { ...snap, now: m.closesAt + m.lookbackSecs + after };
}
function screen(snap: Snapshot, ui: Partial<UiState> = {}) {
  const v = buildScreen(snap, initialUi({ detail: { kind: "market", id: ID, mode: "buy" }, ...ui }));
  if (v.kind !== "screen" || v.detail?.kind !== "market") throw new Error("no market detail");
  return { ...v, detail: v.detail };
}
const position = (snap: Snapshot) => screen(snap).detail.position;

describe("redeeming pairs", () => {
  it("offers the smaller side for $1 a pair and says what is left over", () => {
    expect(position(snapshot(0))).toMatchObject({
      claim: null, redeem: { label: "Redeem 10.06 pairs for $10.06", note: "1 YES + 1 NO redeems for $1. The 0.39 YES left over stays in your account." },
    });
    expect(position(snapshot(0, { positions: both(3, 5.5) }))!.redeem).toEqual({ label: "Redeem 3 pairs for $3.00", note: "1 YES + 1 NO redeems for $1. The 2.5 NO left over stays in your account." });
  });

  it("leaves out the remainder when the sides match, and reads right for one pair, thousands and dust", () => {
    const redeem = (yes: number, no: number) => position(snapshot(0, { positions: both(yes, no) }))!.redeem!;
    expect(redeem(1, 1)).toEqual({ label: "Redeem 1 pair for $1.00", note: "1 YES + 1 NO redeems for $1." });
    expect(redeem(1234.5, 1234.5).label).toBe("Redeem 1,234.5 pairs for $1,234.50");
    expect(redeem(0.000002, 0.000001)).toEqual({ label: "Redeem <0.01 pairs for <$0.01", note: "1 YES + 1 NO redeems for $1. The <0.01 YES left over stays in your account." });
  });

  it("waits for the end pin, and still offers it days later", () => {
    expect(position(snapshot(-1))!.redeem).toBeNull();
    expect(position(snapshot(5 * 86_400))!.redeem).not.toBeNull();
  });

  it("is not offered for one side only, or where demo trades are off or the market is the fork's", () => {
    expect(position(snapshot(0, { positions: [{ side: "YES", shares: 5, cost: null }] }))!.redeem).toBeNull();
    expect(position(snapshot(0, {}, { liveDemoTrades: "sponsor-unavailable" }))!.redeem).toBeNull();
    expect(position(snapshot(0, {}, { liveDemoTrades: undefined, streamMarketMode: "fork-local" }))!.redeem).toBeNull();
  });

  it("gives way to Claim once the market resolves", () => {
    expect(position(snapshot(60, { outcome: "yes" }))).toMatchObject({ claim: "Claim", redeem: null });
  });

  it("can be found from the Streams and Positions tabs, which open the market to show the amounts", () => {
    const v = screen(snapshot(0));
    const action = { label: "Redeem", intent: { type: "open-market", id: ID } };
    expect(v.streams.stream!.markets.find(m => m.id === ID)!.position!.action).toEqual(action);
    const rows = v.positions.next.filter(r => r.open.id === ID);
    expect(rows.map(r => r.action)).toEqual([expect.objectContaining(action), expect.objectContaining(action)]);
  });
});

describe("a finished trade's message", () => {
  const done = (market: "trading" | "closed", text: string) => reduceUi(initialUi(), { type: "trade", trade: { marketId: ID, state: "done", text, market } }).trade;
  const shown = (snap: Snapshot, trade: UiState["trade"]) => screen(snap, { trade }).detail.trade;

  it("goes when the market's state changes: no buy message above Claim", () => {
    const bought = done("trading", "Demo buy confirmed.");
    expect(shown(snapshot(-60), bought)).toEqual({ state: "done", text: "Demo buy confirmed." });
    expect(shown(snapshot(0), bought)).toBeNull();
    expect(shown(snapshot(60, { outcome: "yes" }), bought)).toBeNull();
    expect(shown(snapshot(60, { outcome: "yes" }), done("closed", "Demo redemption confirmed."))).toBeNull();
  });

  it("is outdated for the toast too, so it cannot pop up again over the new state", () => {
    const trade = { marketId: ID, state: "done" as const, text: "Demo buy confirmed.", market: "trading" as const };
    expect(tradeOutdated(trade, "trading")).toBe(false);
    expect(tradeOutdated(trade, "closed")).toBe(true);
    expect(tradeOutdated({ ...trade, state: "running" }, "closed")).toBe(false);
  });

  it("keeps a failure when the Trader leaves, comes back or edits the order, until the next trade replaces it", () => {
    const failed = { marketId: ID, state: "failed" as const, text: "Could not confirm transaction 5abc.", market: "trading" as const };
    let ui = reduceUi(initialUi(), { type: "trade", trade: failed });
    ui = reduceUi(ui, { type: "close-detail" });
    ui = reduceUi(ui, { type: "open-market", id: ID });
    ui = reduceUi(ui, { type: "amount", text: "5" });
    expect(ui.trade).toEqual(failed);
    const next = { ...failed, state: "running" as const, text: "Starting…" };
    expect(reduceUi(ui, { type: "trade", trade: next }).trade).toEqual(next);
  });

  it("stays while the state does, and a running trade always shows", () => {
    expect(shown(snapshot(900), done("closed", "Demo redemption confirmed: 1 pair for $1.00."))).not.toBeNull();
    const running = { marketId: ID, state: "running" as const, text: "Signing…", market: "trading" as const };
    expect(shown(snapshot(0), running)).toEqual({ state: "running", text: "Signing…" });
  });
});
