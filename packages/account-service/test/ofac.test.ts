import { describe, expect, it } from "vitest";
import { loadSanctionedSolana, solanaAddressesFromSdn } from "../src/ofac.ts";

describe("OFAC list", () => {
  it("extracts only SOL addresses from SDN remarks", () => {
    const csv = `1,"X",-0- ,"Digital Currency Address - XBT 1abc; Digital Currency Address - SOL 42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi; Digital Currency Address - ETH 0xabc"`;
    expect(solanaAddressesFromSdn(csv)).toEqual(["42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi"]);
  });
  it("the committed list loads and matches", () => {
    const is = loadSanctionedSolana();
    expect(is("6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U")).toBe(true);
    expect(is("11111111111111111111111111111111")).toBe(false);
  });
});
