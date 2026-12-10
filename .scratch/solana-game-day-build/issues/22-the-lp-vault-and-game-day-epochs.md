# 22: The LP vault and game-day epochs

**Source:** [the spec](../../memecoin-game-day/spec.md) (phase 2).

**Blocked by:** 21

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the shared vault that seeds every Stream market. SPL shares minted and burned by the vault PDA; deposits and withdrawals queued; at the game day's end the vault stops seeding and a permissionless `roll_epoch` (failing while any market is open) executes the queue at plain-USDC NAV. Opening takes V₀ = min(Liquidity cap, 2% of epoch NAV, the coin's headroom), greyed out below $50. Permissionless `harvest` and `settle` return liquidity. Fees split 80% vault / 10% Streamer / 10% product. A deposit allowlist (treasury only) and TVL cap held by the Squads 2-of-3.

- [ ] Properties: shares move only in `roll_epoch` with nothing open; V₀ never exceeds its bound; `settle` returns the vault's whole position; payouts and withdrawals never exceed the vault's USDC; only allowlisted keys deposit while the allowlist is on
- [ ] The fee splits exactly 80/10/10 and the Streamer's and product's shares never draw on the vault
- [ ] Per-coin headroom shares one Liquidity cap across a coin's open markets at the smallest d
- [ ] Correctness never depends on `harvest` being called

## Resolution

Merged to Flashstep `integration/solana-game-day` at d9dfba0 (fast-forward). The vault lives in `predict_fork`: queued deposits and withdrawals, `roll_epoch` (fails while any market is open or before the game day ends, executes the queue at plain-USDC NAV), `seed_market` with V₀ = min(cap, 2% of epoch NAV, coin headroom) and a $50 floor, `harvest`, `settle_position`, allowlist and TVL cap, and `sweep_fees_split` (80/10/10 from the market's fee vault only; plain `sweep_fees` fails once a streamer is set). `Market` gained `streamer` and `product` (LEN 600). `deposit_liquidity` was refactored into `lp_core::add_liquidity` with behaviour kept. Tests (`cargo test -p predict-fork`): 74 unit, 17 fork, 17 LiteSVM vault tests, 1 solvency proptest, plus a stateful vault proptest. All four criteria done; LiteSVM only, no Surfpool tests. Later tickets need: the first epoch has NAV 0 so it is deposit-only until the first roll; the opener passes `liquidity_cap` (computed off-chain); the crank must call `settle_position` after each settle or `roll_epoch` stays blocked; `seed_market` costs about 428k CU, so set the limit to 1.4M. Account layouts are in NOTES.md.
