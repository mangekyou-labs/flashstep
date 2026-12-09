/** The Crank's heartbeat on the screen: Late at 10 minutes, and "Crank delayed" when the heartbeat is stale. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi } from "./index";
import { NOW, sceneSnapshot } from "./fixtures";

function view(mut: (s: ReturnType<typeof sceneSnapshot>) => void, ui = {}) {
  const snap = sceneSnapshot("live");
  mut(snap);
  const v = buildScreen(snap, initialUi({ tab: "streams", ...ui }));
  if (v.kind !== "screen") throw new Error("blocked");
  return v;
}
const DELAYED = "Crank delayed. No new markets are opening; open markets keep trading.";

describe("Late", () => {
  it("appears at exactly 10 minutes past the end Reading's lookback, not at 9:59", () => {
    // pnut2-thin's lookback ends at NOW in the crank-late fixture (it shows "Late by 11:40" at NOW + 700).
    const at = (offset: number) => {
      const snap = sceneSnapshot("crank-late");
      snap.now = NOW + offset;
      snap.slate = snap.slate.map(g => ({ ...g, pricesAt: snap.now - 1 }));
      snap.crank = { leaderBeatAt: snap.now - 1 };
      const v = buildScreen(snap, initialUi({ tab: "streams", streamId: "pnut2" }));
      if (v.kind !== "screen") throw new Error("blocked");
      return v.banners;
    };
    expect(at(599).join("|")).not.toMatch(/waiting for a result/);
    expect(at(600).join("|")).toMatch(/waiting for a result/);
  });
});

describe("Crank delayed on a stale heartbeat", () => {
  it("shows when the leader heartbeat is older than 15 s, and says what still works", () => {
    const v = view(s => (s.crank = { leaderBeatAt: s.now - 16 }));
    expect(v.banners).toContain(DELAYED);
  });

  it("is quiet at exactly 15 s, and when no heartbeat is known (fixtures)", () => {
    expect(view(s => (s.crank = { leaderBeatAt: s.now - 15 })).banners).not.toContain(DELAYED);
    expect(view(() => {}).banners).not.toContain(DELAYED);
  });

  it("a Crank never seen is stale", () => {
    expect(view(s => (s.crank = { leaderBeatAt: null })).banners).toContain(DELAYED);
  });

  it("stacks with other source banners and is not doubled by Late markets", () => {
    const v = view(s => {
      s.crank = { leaderBeatAt: s.now - 60 };
      s.slate = s.slate.map(g => ({ ...g, pricesAt: s.now - 12 }));
    });
    expect(v.banners).toContain("Game prices delayed.");
    expect(v.banners.filter(b => b.startsWith("Crank delayed"))).toEqual([DELAYED]);
  });

  it("marks markets that haven't opened as paused, while open ones keep their Closes-in chip", () => {
    const v = view(s => (s.crank = { leaderBeatAt: s.now - 60 }), { streamId: "bonker" });
    const labels = v.streams.stream!.markets.map(m => m.state.label);
    expect(labels).toContain("Opening paused");
    expect(labels.some(l => l.startsWith("Closes in"))).toBe(true);
  });
});
