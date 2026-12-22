import { describe, expect, it } from "vitest";
import { isRehearsalName, isSyntheticId, syntheticIdMint, upOrDownName, withoutRehearsalMarker } from "../src/index.ts";

describe("an Up or down market's on-chain name", () => {
  it("says it is a rehearsal only when it is one", () => {
    expect(upOrDownName({ coin: "$COIN", windowMin: 15 })).toBe("$COIN Up in 15 min");
    expect(upOrDownName({ coin: "$COIN", windowMin: 15, rehearsal: true })).toBe("Rehearsal: $COIN Up in 15 min");
    expect(isRehearsalName("Rehearsal: $COIN Up in 15 min")).toBe(true);
    expect(isRehearsalName("$COIN Up in 15 min")).toBe(false);
    expect(isRehearsalName("Rehearsal Up in 15 min")).toBe(false); // a coin may be called Rehearsal
  });

  it("fits Predict's 64 bytes with the longest ticker", () => {
    const longest = upOrDownName({ coin: "$ABCDEFGHIJKLMNOP", windowMin: 15, rehearsal: true });
    expect(longest).toBe("Rehearsal: $ABCDEFGHIJKLMNOP Up in 15 min");
    expect(new TextEncoder().encode(longest).length).toBeLessThanOrEqual(64);
  });

  it("reads the same without the marker as an ordinary market's", () => {
    expect(withoutRehearsalMarker("Rehearsal: $COIN Up in 15 min")).toBe("$COIN Up in 15 min");
    expect(withoutRehearsalMarker("$COIN Up in 15 min")).toBe("$COIN Up in 15 min");
  });
});

it("knows a synthetic Streamer's id and the coin in it", () => {
  expect(isSyntheticId("synthetic-MINT")).toBe(true);
  expect(isSyntheticId("stream-1")).toBe(false);
  expect(syntheticIdMint("synthetic-MINT")).toBe("MINT");
});
