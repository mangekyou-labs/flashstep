/** The Streams tab for verified Streams: player, holdings disclosure, the Streamer's own position. */
import { describe, expect, it } from "vitest";
import { buildScreen, initialUi } from "./index";
import { sceneSnapshot } from "./fixtures";
import type { LiveStreamSource } from "./types";

function streamsView(mut: (s: { streams: LiveStreamSource[] }) => void) {
  const snap = sceneSnapshot("live");
  mut(snap as { streams: LiveStreamSource[] });
  const v = buildScreen(snap, initialUi({ tab: "streams" }));
  if (v.kind !== "screen" || !v.streams.stream) throw new Error("no stream");
  return v.streams.stream;
}

describe("the holdings disclosure", () => {
  it("says what the Streamer and the creator hold, with no badge under 5%", () => {
    const s = streamsView(snap => (snap.streams[0].holdings = { streamerPct: 4.2, creatorPct: 1.5, knownWalletsOnly: false }));
    expect(s.holdNote).toBe("Streamer holds 4.2% of supply · creator holds 1.5%");
    expect(s.holdBadge).toBeNull();
  });

  it("marks the figures 'known wallets only' once a wallet is at 5% or more", () => {
    const s = streamsView(snap => (snap.streams[0].holdings = { streamerPct: 5, creatorPct: 12.25, knownWalletsOnly: true }));
    expect(s.holdNote).toBe("Streamer holds 5% of supply · creator holds 12.25%");
    expect(s.holdBadge).toBe("known wallets only");
  });

  it("leaves the creator out when unknown, and shows nothing when holdings could not be read", () => {
    expect(streamsView(snap => (snap.streams[0].holdings = { streamerPct: 2, creatorPct: null, knownWalletsOnly: false })).holdNote).toBe("Streamer holds 2% of supply · creator unknown");
    const none = streamsView(snap => {
      delete snap.streams[0].holdPct;
      delete snap.streams[0].holdings;
    });
    expect(none.holdNote).toBeNull();
    expect(none.holdBadge).toBeNull();
  });
});

describe("the player", () => {
  it("passes an embed through, and a Pump.fun link with its label", () => {
    expect(streamsView(snap => (snap.streams[0].player = { kind: "embed", platform: "Twitch", src: "https://player.twitch.tv/?channel=a&parent=h" })).player).toEqual({
      kind: "embed",
      src: "https://player.twitch.tv/?channel=a&parent=h",
      title: "Twitch player",
    });
    expect(streamsView(snap => (snap.streams[0].player = { kind: "link", platform: "Pump.fun", href: "https://pump.fun/coin/x", label: "Watch on Pump.fun", thumbnail: "https://i/x.png" })).player).toEqual({
      kind: "link",
      href: "https://pump.fun/coin/x",
      label: "Watch on Pump.fun",
      thumbnail: "https://i/x.png",
    });
  });

  it("is a placeholder when no player is known", () => {
    expect(streamsView(() => {}).player).toEqual({ kind: "placeholder", label: "Pump.fun player (placeholder)" });
  });
});

describe("the Streamer's own position", () => {
  it("shows it on each market so a Trader can see if the Streamer trades against them", () => {
    const s = streamsView(snap => {
      snap.streams[0].markets[0].streamerPosition = { side: "NO", shares: 120, cost: 48 };
      snap.streams[0].markets[1].streamerPosition = null;
    });
    expect(s.markets[0].streamerPosition).toBe("Streamer holds NO · 120 shares");
    expect(s.markets[1].streamerPosition).toBe("Streamer holds nothing here");
  });

  it("shows nothing, not 'holds nothing', until the Streamer's position has been read", () => {
    expect(streamsView(() => {}).markets[0].streamerPosition).toBeNull();
  });
});
