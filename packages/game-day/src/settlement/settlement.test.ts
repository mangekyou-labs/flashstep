import { describe, expect, it } from "vitest";
import { aboutSettlement, KNOWN_RISKS, settlementConfigFromEnv } from "./settlement";

describe("Known risks", () => {
  it("lists the spec's eight, in order", () => {
    expect(KNOWN_RISKS).toHaveLength(8);
    expect(KNOWN_RISKS[0]).toBe("Jupiter's Prediction API is in beta, so a Game falls back to read-only or hides.");
    expect(KNOWN_RISKS[1]).toBe("Games are settled by trusting Polymarket and Jupiter's result-writing key, and Jupiter's program is upgradeable.");
    expect(KNOWN_RISKS[2]).toBe("Predict is unaudited, with a one-key upgrade authority.");
    expect(KNOWN_RISKS[3]).toBe("Our Crank reports Stream results in phase 1. Each report is checkable, but a wrong report can't be undone.");
    expect(KNOWN_RISKS[4]).toBe("Rights to display scores and cache Jupiter data are unconfirmed, and so is coverage of Polymarket-sourced data under Polymarket's Terms.");
    expect(KNOWN_RISKS[5]).toBe("Stream markets with an LP vault likely match the facts of the CFTC's 2022 Polymarket order, so there is no real-money Stream market and no public LP deposits without a legal opinion.");
    expect(KNOWN_RISKS[6]).toBe("The IP block can be evaded, and there is no KYC.");
    expect(KNOWN_RISKS[7]).toBe("Vietnam's local law bans online betting.");
  });
});

describe("About settlement", () => {
  it("names the Jupiter, Predict and Readings programs with who can upgrade them", () => {
    const rows = aboutSettlement({
      readingsProgram: "Read111",
      predictProgram: "Pred111",
      upgradeAuthorities: { readings: "AuthR", predict: "AuthP" },
      crankKeys: ["CrankA", "CrankB"],
    });
    expect(rows.programs).toEqual([
      { name: "Jupiter Prediction (Games)", id: "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp", upgradeAuthority: "Held by Jupiter. The program is upgradeable." },
      { name: "Predict (Streams)", id: "Pred111", upgradeAuthority: "AuthP" },
      { name: "Readings", id: "Read111", upgradeAuthority: "AuthR" },
    ]);
    expect(rows.crankKeys).toEqual(["CrankA", "CrankB"]);
  });

  it("says plainly what is not published yet instead of leaving a blank", () => {
    const rows = aboutSettlement({});
    expect(rows.programs[1]).toMatchObject({ id: "Not published yet", upgradeAuthority: "Not published yet" });
    expect(rows.crankKeys).toEqual([]);
    expect(rows.crankNote).toBe("Not published yet");
  });
});

describe("settlementConfigFromEnv", () => {
  it("reads program ids, authorities and a comma list of Crank keys", () => {
    expect(
      settlementConfigFromEnv({ NEXT_PUBLIC_READINGS_PROGRAM: "R", NEXT_PUBLIC_PREDICT_UPGRADE_AUTHORITY: "A", NEXT_PUBLIC_CRANK_KEYS: "k1, k2," }),
    ).toEqual({ readingsProgram: "R", predictProgram: undefined, upgradeAuthorities: { readings: undefined, predict: "A" }, crankKeys: ["k1", "k2"] });
  });
});
