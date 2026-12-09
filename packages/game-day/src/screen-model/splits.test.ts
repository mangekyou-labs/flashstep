/** Splits, the top-up and the Check on the detail panel. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi, reduceUi } from "./index";
import { sceneSnapshot } from "./fixtures";

const open = { kind: "market", id: "pnut2-thin", mode: "buy" } as const;
function detail(mut: (m: ReturnType<typeof sceneSnapshot>["streams"][0]["markets"][0]) => void = () => {}, ui = initialUi({ detail: open })) {
  const snap = sceneSnapshot("live");
  mut(snap.streams.flatMap(x => x.markets).find(m => m.id === "pnut2-thin")!);
  const v = buildScreen(snap, ui);
  if (v.kind !== "screen" || v.detail?.kind !== "market") throw new Error("no market detail");
  return v.detail;
}

describe("a Split on the detail panel", () => {
  it("thin data says 'Split: too few Samples' and pays 50¢ a share", () => {
    const d = detail();
    expect(d.id).toBe("pnut2-thin");
    expect(d.report?.splitLabel).toBe("Split: too few Samples");
    expect(d.report?.payLine).toBe("Every share pays 50¢. Your 20 YES shares pay $10.00 Demo USDC.");
    expect(d.position?.text).toContain("worth $10.00");
  });

  it("a Tie says 'Split (topped up by our crank)' and pays 50¢ a share too", () => {
    const d = detail(m => (m.splitWhy = "tie"));
    expect(d.report?.splitLabel).toBe("Split (topped up by our crank)");
    expect(d.report?.payLine).toContain("Every share pays 50¢");
  });

  it("links both mainnet Reading accounts and shows the Sample count, median and the rule", () => {
    const r = detail().report!;
    expect(r.links.map(l => l.label)).toEqual(["Start Reading", "End Reading"]);
    expect(r.links[0].href).toMatch(/^https:\/\/explorer\.solana\.com\/address\/.+/);
    expect(r.links[0].href).not.toContain("cluster=");
    expect(r.readings.map(x => x.sampleCount)).toEqual(["41 Samples", "12 Samples (thin)"]);
    expect(r.readings[0].median).toBe("27.958993476 lamports a token");
    expect(r.rule).toMatch(/median of the Samples in the 30 seconds before/);
    expect(r.rule).toMatch(/A tie, or a Reading with fewer than 20 Samples or an empty 5 s slice, is a Split/);
  });

  it("shows the top-up snapshot (slot, holders, amounts) beside the market", () => {
    const t = detail().report!.topUp!;
    expect(t.summary).toBe("Top-up snapshot at slot 412,000,100: 2 YES holders, $12.50 Demo USDC sent.");
    expect(t.holders).toEqual(["8Fq3…vN2k: 20 shares, $10.00", "Hq7a…9sWe: 5 shares, $2.50"]);
  });

  it("says an unresolved market leaves only pair redemption", () => {
    expect(detail().report!.unresolvedNote).toBe("If a market is never resolved, the only way out is pair redemption: 1 YES + 1 NO redeems for $1.");
  });

  it("has no report block until the market has a result", () => {
    const snap = sceneSnapshot("live");
    const v = buildScreen(snap, initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } }));
    if (v.kind !== "screen" || v.detail?.kind !== "market") throw new Error();
    expect(v.detail.report).toBeNull();
  });
});

describe("the Check button", () => {
  const ui = (checks: Record<string, any>) => initialUi({ detail: open, checks });
  it("starts idle with a Check button", () => {
    expect(detail().report!.check).toEqual({ label: "Check", state: "idle", message: null });
  });
  it("shows ✓ when the browser recomputes the same", () => {
    const r = reduceUi(ui({}), { type: "check-result", marketId: "pnut2-thin", result: { ok: true } });
    expect(detail(() => {}, r).report!.check).toEqual({ label: "Check", state: "ok", message: "✓ Report matches the Readings" });
  });
  it("shows 'Report disagrees with Readings' on a tampered report", () => {
    const r = reduceUi(ui({}), { type: "check-result", marketId: "pnut2-thin", result: { ok: false, why: "Reading R2: median" } });
    expect(detail(() => {}, r).report!.check).toEqual({ label: "Check", state: "disagrees", message: "Report disagrees with Readings (Reading R2: median)" });
  });
  it("disables while running", () => {
    expect(detail(() => {}, reduceUi(ui({}), { type: "check-running", marketId: "pnut2-thin" })).report!.check!.state).toBe("running");
  });
});
