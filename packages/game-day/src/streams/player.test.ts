import { describe, expect, it } from "vitest";
import { playerFor } from "./player";

const opts = { parentHost: "gameday.example.com", thumbnail: "https://img.example/c.png" };

describe("the Stream player", () => {
  it("embeds YouTube from a watch, short or live link", () => {
    for (const u of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/live/dQw4w9WgXcQ?feature=share"]) {
      expect(playerFor(u, opts)).toEqual({ kind: "embed", platform: "YouTube", src: "https://www.youtube.com/embed/dQw4w9WgXcQ" });
    }
  });

  it("embeds a YouTube channel's live stream", () => {
    expect(playerFor("https://www.youtube.com/channel/UCabc123", opts)).toEqual({ kind: "embed", platform: "YouTube", src: "https://www.youtube.com/embed/live_stream?channel=UCabc123" });
  });

  it("falls back to a link for a YouTube handle, which cannot be embedded", () => {
    expect(playerFor("https://www.youtube.com/@devcook", opts)).toMatchObject({ kind: "link", href: "https://www.youtube.com/@devcook", label: "Watch on YouTube" });
  });

  it("embeds Twitch with the page's host as `parent`, which Twitch requires", () => {
    expect(playerFor("https://www.twitch.tv/DevCook", opts)).toEqual({
      kind: "embed",
      platform: "Twitch",
      src: "https://player.twitch.tv/?channel=devcook&parent=gameday.example.com",
    });
  });

  it("embeds Kick", () => {
    expect(playerFor("https://kick.com/devcook", opts)).toEqual({ kind: "embed", platform: "Kick", src: "https://player.kick.com/devcook" });
  });

  it("shows Pump.fun as a thumbnail and Watch on Pump.fun, never an embed", () => {
    expect(playerFor("https://pump.fun/coin/BonkerMint", opts)).toEqual({
      kind: "link",
      platform: "Pump.fun",
      href: "https://pump.fun/coin/BonkerMint",
      label: "Watch on Pump.fun",
      thumbnail: "https://img.example/c.png",
    });
  });

  it("refuses anything that is not one of the four platforms, and non-https links", () => {
    expect(playerFor("https://evil.example/watch?v=x", opts)).toBeNull();
    expect(playerFor("javascript:alert(1)", opts)).toBeNull();
    expect(playerFor("http://www.twitch.tv/devcook", opts)).toBeNull();
    expect(playerFor("https://www.twitch.tv.evil.example/devcook", opts)).toBeNull();
  });

  it("encodes the Twitch channel and parent so they can't add parameters", () => {
    expect(playerFor("https://www.twitch.tv/a&parent=evil.com", opts)).toBeNull();
  });
});
