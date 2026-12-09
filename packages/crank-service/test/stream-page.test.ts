import { describe, expect, it } from "vitest";
import { pumpCreatorFrom, titleAndDescription } from "../src/stream-page.ts";

describe("title and description of a stream page", () => {
  it("reads <title>, og and meta descriptions, and YouTube's shortDescription, but not the page body", () => {
    const html = `<html><head><title>Bonker day &amp; chill</title>
      <meta property="og:description" content="Code FS-AAAA1111 inside">
      <meta name="description" content='second "line"'></head>
      <body>chat says FS-BODYCODE</body>
      <script>var x={"shortDescription":"yt desc FS-YT\\nmore"}</script></html>`;
    const t = titleAndDescription(html);
    expect(t).toContain("Bonker day & chill");
    expect(t).toContain("FS-AAAA1111");
    expect(t).toContain("second \"line\"");
    expect(t).toContain("yt desc FS-YT\nmore");
    expect(t).not.toContain("FS-BODYCODE");
  });
});

describe("the Pump.fun livestream response", () => {
  it("returns creatorAddress, whether at the top or nested, else null", () => {
    expect(pumpCreatorFrom({ creatorAddress: "A" })).toBe("A");
    expect(pumpCreatorFrom({ livestream: { creatorAddress: "B" } })).toBe("B");
    expect(pumpCreatorFrom([{ creatorAddress: "C" }])).toBe("C");
    expect(pumpCreatorFrom({ other: 1 })).toBeNull();
    expect(pumpCreatorFrom(null)).toBeNull();
  });
});
