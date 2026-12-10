# 07: Above a market cap as a mirrored pair

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 04

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the everyday Template. On an open request the Crank takes an opening Reading, which fixes the threshold from the menu (−50%, −20%, +20%, +50%, 2×, rounded to a readable figure, USD via the posted Pyth price) and the Liquidity cap (V₀ ≤ 1.2% × Q × d, minimum $50). It seeds each side at Φ(ln(cap_now / threshold) / (σ√time_left)) from the coin's 1-hour realised volatility and opens the mirror pair (−20% with +20%, −50% with 2×) together. End time at most 2 hours out. Up or down is offered only where its Q rule passes (Q ≈ $83k).

- [ ] A threshold whose seed falls outside 10¢–90¢ isn't offered, and then neither is its mirror
- [ ] A coin whose cap comes out under $50 shows "Not enough liquidity" for that Template
- [ ] Coins with mint authority not revoked, mayhem coins and older buy paths get no market cap Template
- [ ] The seed and cap maths live in the maths crate with proptests
- [ ] The card calls the Liquidity cap advisory until phase 2

## Resolution

Merged to Flashstep `integration/solana-game-day` at c02089a.

**What it added:**
- `game-day-math::above_cap` (Rust) holds the seed, menu, mirror, Liquidity cap and Up or down Q maths, with proptests.
- A TypeScript mirror in `predict-client` is pinned to the same golden JSON: 324 cases from an independent `math.erf` reference.
- The keeper opens the mirrored pair, with `aboveCapEligibility` deciding which coins get the Template.
- The screen model shows "Not enough liquidity" and the advisory Liquidity cap.

**Acceptance criteria (all five done):**
- If either side's seed falls outside 10¢–90¢, neither side opens, and +50% is never offered.
- A cap under $50 shows "Not enough liquidity".
- Coins that are unrevoked-mint, mayhem or on an older buy path get no Template.
- The maths has proptests and the golden test.
- The card calls the Liquidity cap advisory.

**Tests:** `cargo test -p game-day-math` (28 + 1 golden), `yarn predict:test` (37), `crank:test` (54) and `game-day:test` (71), plus type checks.

**Partial:**
- The keeper's caller supplies Q, the 1-hour price history, `isMayhem` and `currentBuyPath`. None of them is read from chain yet; see `config/keeper.example.json`.
- Nothing ran on Surfpool.
- The UI isn't wired to live data.
- Predict stores no threshold, so the scheduler must keep each side's `thresholdLamports`. Both Readings of a pair are filed under the low market's address.
