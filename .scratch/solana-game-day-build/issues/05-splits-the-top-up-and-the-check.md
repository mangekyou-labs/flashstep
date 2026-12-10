# 05: Splits, the top-up and the Check

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 04

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** what happens when no side can be called, and how a Trader checks any report. On a Tie or a thin Reading at either end, the Crank resolves No, snapshots YES holders at a slot no earlier than the resolve (leaving out the pool's own YES), sends 0.5 mock USDC per share (creating token accounts as needed, batched) and publishes the snapshot. The detail panel shows links to both mainnet Reading accounts, the Sample count, the median and the rule, and a **Check** button that rereads the Samples in the browser with the maths crate and shows ✓ or "Report disagrees with Readings".

- [ ] Tie → "Split (topped up by our crank)"; thin data → "Split: too few Samples"; both pay 50¢ a share on the screen and after the top-up
- [ ] The top-up snapshot (slot, holders, amounts) is shown beside the market and the Check covers it
- [ ] The Check and the program compute the median with the same crate
- [ ] A tampered report in a test shows "Report disagrees with Readings"
- [ ] The disclosure says an unresolved market leaves only pair redemption (1 YES + 1 NO → $1)

## Resolution

Merged to Flashstep `integration/solana-game-day` at ea95c05.

**What was added:**
- `game-day-math::check` recomputes a Reading from its Samples.
- A dependency-free wasm wrapper, `game-day-check`, is committed as `packages/game-day/public/check.wasm`, so the browser and the program share the same median.
- The keeper tops up YES holders on a Split. It is resumable and never pays a holder twice.
- The detail panel shows the Reading links, Sample count, median, rule, top-up snapshot and the Check.

**Acceptance criteria:** all five are done.
- Tie and thin each have their own label, and both show "Every share pays 50¢".
- The snapshot is shown beside the market, and the Check covers it.
- The Check and the program use the same median crate.
- "Report disagrees with Readings" shows for a tampered median, count, thin flag or top-up amount.
- The disclosure covers pair redemption.

**Tests:** all pass.
- `yarn crank:test` (59), `predict:test` (37) and `game-day:test` (126), with type checks.
- `cargo test -p game-day-math -p game-day-check` (32 + 1).

**Partial:**
- `close_samples` removes the Samples, so the browser Check can't reread them from chain after the log is closed. The Crank must keep logs open or archive them; until then the Check shows "Could not reread the Samples".
- Live data isn't wired. Fixture mode checks Samples synthesised from each Reading.
- The top-up snapshot store is one set of JSON files per host (`TOPUP_DIR`). A standby that takes over does nothing rather than pay twice, so the directory must be shared and served.
- Nothing ran on a chain. `rpcYesHolders` is untested.
- The pool's own YES is excluded by owner == market. Where Predict actually holds pool YES isn't verified.

**User steps:**
1. Fund the resolver's mUSDC account on devnet.
2. Share and serve `TOPUP_DIR`.
3. After any maths change, rebuild the wasm with `bash packages/solana/scripts/build-check-wasm.sh`.
