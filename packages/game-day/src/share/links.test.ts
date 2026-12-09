import { describe, expect, it } from "vitest";
import { buildCard, type CardSpec } from "./card";
import { inAppBrowser, ogImagePath, shareTargets, shareUrl } from "./links";

const game: CardSpec = { kind: "game", home: "Arsenal", away: "Chelsea", result: "home", side: "YES", entry: 46, now: 58 };

describe("share links", () => {
  it("a Game link is /g/<id> with the card in the query, and carries no address", () => {
    const u = new URL(shareUrl("https://gameday.example", "game", "evt-1", game));
    expect(u.pathname).toBe("/g/evt-1");
    expect(u.searchParams.get("h")).toBe("Arsenal");
    expect(u.searchParams.get("e")).toBe("46");
  });
  it("a Stream market link is /m/<id>", () => {
    expect(new URL(shareUrl("https://x.example", "market", "pnut-5", { kind: "market", title: "PNUT" })).pathname).toBe("/m/pnut-5");
  });
  it("the id is escaped", () => {
    expect(shareUrl("https://x.example", "game", "a/b c", game)).toContain("/g/a%2Fb%20c?");
  });
  it("the image path mirrors the link", () => {
    expect(ogImagePath("game", "evt-1", "k=game")).toBe("/og/g/evt-1?k=game");
    expect(ogImagePath("market", "m1", "k=market")).toBe("/og/m/m1?k=market");
  });
  it("X and Telegram targets carry the link and the text", () => {
    const t = shareTargets("https://x.example/g/1?k=game", "A Trader's YES");
    expect(t.x).toBe("https://twitter.com/intent/tweet?text=A%20Trader's%20YES&url=https%3A%2F%2Fx.example%2Fg%2F1%3Fk%3Dgame");
    expect(t.telegram).toBe("https://t.me/share/url?url=https%3A%2F%2Fx.example%2Fg%2F1%3Fk%3Dgame&text=A%20Trader's%20YES");
  });
});

describe("in-app browsers", () => {
  it("spots X and Telegram", () => {
    expect(inAppBrowser("Mozilla/5.0 (iPhone) AppleWebKit Mobile Twitter for iPhone")).toBe("x");
    expect(inAppBrowser("Mozilla/5.0 (Linux; Android 14) Telegram-Android/10.0")).toBe("telegram");
    expect(inAppBrowser("Mozilla/5.0 (iPhone) Safari/604.1")).toBeNull();
  });
});

it("shares a recap with a date-scoped opaque link and separate percentage-only returns", () => {
  const id = "2026-12-08.0123456789abcdef0123456789abcdef0123456789abcdef";
  const spec = {
    kind: "recap",
    recap: {
      date: "2026-12-08",
      returns: { game: "25", demo: "-15" },
      positions: [{ title: "COIN up", collateral: "demo", outcome: "lost", returnPercent: "-100" }],
    },
  } as const;
  const url = shareUrl("https://flashstep.example", "recap", id, spec);
  expect(url).toBe(`https://flashstep.example/r/${id}`);
  expect(ogImagePath("recap", id, "")).toBe(`/og/r/${id}`);
  const preview = buildCard(spec);
  expect(preview.title).toBe("Game-day recap · 2026-12-08");
  expect(preview.line).toBe("A Trader’s net return · Games +25% · Demo −15%");
  expect(preview.rows).toEqual(["COIN up · Demo · Lost · −100%"]);
  expect(JSON.stringify(preview)).not.toContain("$");
});
