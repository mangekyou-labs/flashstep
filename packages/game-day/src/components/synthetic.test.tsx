/** Every place a synthetic market appears says it is a rehearsal, and none of them claims a broadcast (ticket 29). */
import { PREDICT_PROGRAM } from "@flashstep/predict-client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type StreamMarketSource, type Snapshot, buildScreen, initialUi, sceneSnapshot } from "~/screen-model";
import { buildCard } from "~/share/card";
import { withPredictHoldings } from "~/streams/predict-live";
import { BroadcastCards } from "./BroadcastCards";
import { GameDayScreen } from "./GameDayScreen";
import { StreamerBroadcast } from "./StreamerBroadcast";

const LABEL = "Rehearsal market";
const NOTE = "Opened by the operator for testing. No Streamer or broadcast is behind it.";
const BROADCAST_CLAIMS = /LIVE|Live Stream|watching|Twitch|YouTube|Kick|Pump\.fun|Streamer holds|player|undefined/;

const market: StreamMarketSource = {
  id: "rehearsal", template: "updown", title: "Will $TEST be up in 15 min?", windowMin: 15, opensAt: 1000, closesAt: 1900,
  lookbackSecs: 30, chance: 50, history: [50], resolver: "8Fq3aTgZu4mWk1cXrLhJ9aYb7sDe5nQ2oVxCzPrvN2k",
  outcomeMints: { YES: "yes-mint", NO: "no-mint" },
};
function snapshot(over: Partial<StreamMarketSource> = {}, o: { held?: "YES" | "NO"; now?: number; withLive?: boolean } = {}): Snapshot {
  const base = sceneSnapshot("live");
  const own = [{ id: "synthetic-mint", synthetic: true as const, coin: "$TEST", markets: [{ ...market, ...over }] }];
  const streams = o.held ? withPredictHoldings(own, new Map([[market.outcomeMints![o.held], 12]])) : own;
  return { ...base, slate: [], positions: [], follows: [], liveDemoTrades: "configured", now: o.now ?? 1400, streams: o.withLive ? [...base.streams, ...streams] : streams };
}
function screen(snap: Snapshot, ui: Parameters<typeof initialUi>[0]) {
  const view = buildScreen(snap, initialUi(ui));
  if (view.kind !== "screen") throw new Error("blocked");
  return { view, html: renderToStaticMarkup(<GameDayScreen view={view} dispatch={() => {}} toast={null} />) };
}
const detail = (mode: "buy" | "sell" = "buy", side?: "YES" | "NO") => ({ detail: { kind: "market" as const, id: "rehearsal", mode, side } });

describe("the rehearsal label", () => {
  it("is on the Streams tab, with nothing that claims a broadcast", () => {
    const { html } = screen(snapshot(), { tab: "streams" });
    expect(html).toContain(LABEL);
    expect(html).toContain(NOTE);
    expect(html).toContain("Yes 50¢");
    expect(html).not.toMatch(BROADCAST_CLAIMS);
  });

  it("is on every card shared from the detail", () => {
    const shared = (snap: Snapshot, id = "rehearsal") => {
      const d = screen(snap, { detail: { kind: "market", id, mode: "buy" } }).view.detail;
      return d!.share.map(o => buildCard(o.spec).title);
    };
    const priced = snapshot({ position: { side: "YES", shares: 10, cost: 5 } });
    expect(shared(priced)).toHaveLength(2);
    for (const title of shared(priced)) expect(title).toContain(LABEL);
    expect(shared(snapshot({}, { withLive: true }), "bonker-cap").join()).not.toContain(LABEL);
  });

  it("tells the two apart in the tabs when a Stream on the same coin is live", () => {
    const { view } = screen(snapshot({}, { withLive: true }), { tab: "streams" });
    expect(view.streams.tabs.map(t => t.rehearsal)).toEqual([false, false, false, true]);
  });

  it("is on the market detail above the ticket, with nothing that claims a broadcast", () => {
    const { html } = screen(snapshot(), { tab: "games", ...detail() });
    expect(html).toContain(LABEL);
    expect(html.indexOf(NOTE)).toBeGreaterThan(0);
    expect(html.indexOf(NOTE)).toBeLessThan(html.indexOf("Preview"));
    expect(html).not.toMatch(BROADCAST_CLAIMS);
  });

  it("is on the rows that list the market, held or not", () => {
    expect(screen(snapshot(), { tab: "positions" }).view.positions.find[0].sub).toContain(LABEL);
    expect(screen(snapshot({}, { held: "YES" }), { tab: "positions" }).view.positions.next[0].sub).toContain(LABEL);
  });

  it("keeps the market out of the lists of live Streams", () => {
    const snap = snapshot({}, { withLive: false });
    expect(screen(snap, { tab: "positions" }).view.discover).toMatchObject({ newTrader: true, liveStreams: [] });
    const settled = snapshot({}, { withLive: true });
    settled.streams[0].markets[0].outcome = "yes";
    const id = settled.streams[0].markets[0].id;
    const { view } = screen(settled, { detail: { kind: "market", id, mode: "buy" } });
    expect(view.detail).toMatchObject({ kind: "market", more: expect.not.arrayContaining([expect.objectContaining({ id: "rehearsal" })]) });
  });

  it("is on the overlay, even before a market is open", () => {
    const state = { id: "1", account: "a", program: PREDICT_PROGRAM, coin: "$TEST", windowMin: 15 as const, opensAt: 1000, closesAt: 1900, title: market.title, resolver: "r", yes: 50 };
    for (const markets of [[], [state]]) {
      const html = renderToStaticMarkup(<BroadcastCards origin="https://game.example" markets={markets} qr={{}} synthetic />);
      expect(html).toContain(LABEL);
      expect(html).toContain(NOTE);
      expect(html).not.toMatch(BROADCAST_CLAIMS);
    }
    expect(renderToStaticMarkup(<BroadcastCards origin="https://game.example" markets={[state]} qr={{}} />)).not.toContain(LABEL);
  });
});

describe("the overlay before the service answers", () => {
  const overlay = (streamId: string) => renderToStaticMarkup(<StreamerBroadcast streamId={streamId} overlay />);
  it("says rehearsal for a synthetic id, and is unchanged for a Stream", () => {
    expect(overlay("synthetic-mint")).toContain('aria-label="Rehearsal markets"');
    expect(overlay("synthetic-mint")).not.toMatch(BROADCAST_CLAIMS);
    expect(overlay("stream-1")).toContain('aria-label="Live Stream markets"');
  });
});

describe("trading a synthetic market", () => {
  const ticket = (snap: Snapshot, ui: Parameters<typeof initialUi>[0]) => {
    const d = screen(snap, ui).view.detail;
    if (d?.kind !== "market") throw new Error("no detail");
    return d;
  };
  it("offers buying, then selling what the Trader holds", () => {
    expect(ticket(snapshot(), detail()).ticket?.button).toMatchObject({ kind: "buy", disabled: false });
    expect(ticket(snapshot({}, { held: "NO" }), detail("sell", "NO")).ticket?.button).toMatchObject({ kind: "sell", disabled: false });
  });
  it("offers Claim and Check once it settles", () => {
    const reading = { address: "r", sampleCount: 30, emptySlices: 0, medianPrice: 1n, thin: false };
    const report = { readings: [{ ...reading, label: "Start Reading" as const, pinnedAt: 1000 }, { ...reading, label: "End Reading" as const, pinnedAt: 1930 }] };
    const d = ticket(snapshot({ outcome: "yes", report }, { held: "YES", now: 2000 }), detail());
    expect(d.position?.claim).toBe("Claim");
    expect(d.report?.check?.label).toBe("Check");
  });
});
