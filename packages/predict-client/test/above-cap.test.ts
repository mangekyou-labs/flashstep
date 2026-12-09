import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  aboveCapEligibility,
  aboveCapName,
  decideAboveCap,
  liquidityCapUsdc,
  phi,
  planPair,
  quoteUsdc,
  solUsdMicroFromPyth,
  thresholdLamports,
  upOrDownOffered,
  winningSideFor,
} from "../src/index.ts";

// The same file the Rust crate tests against; its values come from Python's math.erf.
const golden = JSON.parse(readFileSync(new URL("../../solana/crates/game-day-math/tests/above_cap_golden.json", import.meta.url), "utf8"));

describe("Above a market cap maths mirror the Rust crate", () => {
  it("agrees with every golden plan, offered or refused", () => {
    expect(golden.length).toBeGreaterThan(300);
    for (const c of golden) expect(planPair(c.facts, c.menuBps), JSON.stringify(c)).toEqual(c.expected);
  });

  it("Phi matches known values", () => {
    expect(phi(0)).toBeCloseTo(0.5, 12);
    expect(phi(1)).toBeCloseTo(0.841344746, 8);
    expect(phi(-1.96)).toBeCloseTo(0.024997895, 8);
  });

  it("a thin Q shows Not enough liquidity and the Up or down Q rule passes at about $83k", () => {
    expect(planPair({ capNowUsd: 1e6, varPerSec: 0.04 / 3600, timeLeftSecs: 3600, quoteUsdc: 1_000_000_000 }, 8000)).toBe("NotEnoughLiquidity");
    expect(liquidityCapUsdc(83_000_000_000, 500)).toBeNull();
    expect(upOrDownOffered(83_334_000_000)).toBe(true);
    expect(upOrDownOffered(83_000_000_000)).toBe(false);
  });

  it("converts Q with the posted Pyth price, and a threshold to lamports", () => {
    expect(quoteUsdc(1_000_000_000_000n, 150_250_000n)).toBe(150_250_000_000);
    // Pyth SOL/USD 15025000000 at exponent -8 = $150.25
    expect(solUsdMicroFromPyth(15_025_000_000n, -8)).toBe(150_250_000n);
    // $1.2M cap at $150 per SOL = 8000 SOL
    expect(thresholdLamports(1_200_000, 150_000_000n)).toBe(8_000_000_000_000n);
  });
});

describe("which coins get the Template", () => {
  const good = { mintAuthorityRevoked: true, isMayhem: false, currentBuyPath: true };
  it("allows a revoked, non-mayhem coin on the current buy path", () => expect(aboveCapEligibility(good)).toEqual({ ok: true }));
  it("refuses an unrevoked mint, a mayhem coin or an older buy path", () => {
    for (const bad of [{ mintAuthorityRevoked: false }, { isMayhem: true }, { currentBuyPath: false }]) {
      expect(aboveCapEligibility({ ...good, ...bad })).toMatchObject({ ok: false });
    }
  });
});

describe("the question and the result", () => {
  it("reads in dollars and UTC", () => {
    expect(aboveCapName("$BONK", 1_200_000, 1_800_003_600)).toBe("$BONK above $1.2M cap by 09:00 UTC");
    expect(aboveCapName("$BONK", 48_000, 1_800_000_000)).toBe("$BONK above $48K cap by 08:00 UTC");
    expect(aboveCapName("$B", 0.5, 1_800_000_000)).toBe("$B above $0.50 cap by 08:00 UTC");
  });

  const r = (cap: bigint | null, over: { thin?: boolean; finalized?: boolean } = {}) => ({ marketCapLamports: cap, thin: false, finalized: true, ...over });
  it("YES above the threshold, NO below, Split on a Tie, a thin Reading or an unknown cap", () => {
    expect(decideAboveCap(100n, r(101n))).toEqual({ outcome: "yes" });
    expect(decideAboveCap(100n, r(99n))).toEqual({ outcome: "no" });
    expect(decideAboveCap(100n, r(100n))).toMatchObject({ outcome: "split", why: "tie" });
    expect(decideAboveCap(100n, r(500n, { thin: true }))).toMatchObject({ outcome: "split", why: "thin" });
    expect(decideAboveCap(100n, r(null))).toMatchObject({ outcome: "split", why: "thin" });
    expect(() => decideAboveCap(100n, r(1n, { finalized: false }))).toThrow(/not finalized/);
    expect(winningSideFor(decideAboveCap(100n, r(101n)))).toBe("Yes");
  });
});
