/** Smoke test: every scene and tab renders from its view without throwing. Logic is tested on the screen model, not here. */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SCENES, buildScreen, initialUi, sceneSnapshot } from "~/screen-model";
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

  it("renders the detail panels", () => {
    expect(html("live", initialUi({ detail: { kind: "game", id: "ars-che", mode: "buy" } }))).toContain("Buy YES · $10.00");
    expect(html("live", initialUi({ detail: { kind: "market", id: "bonker-cap", mode: "buy" } }))).toContain("Buy YES · $5.00");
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
