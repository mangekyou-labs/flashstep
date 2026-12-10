# 23: Streamer-signed markets on the fork

**Source:** [the spec](../../memecoin-game-day/spec.md) (phase 2).

**Blocked by:** 14, 22

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** a verified Streamer opens a market themselves. A Streamer PDA records the linked Stream and mint and a verified flag set only by the registry authority (Squads 2-of-3). The Streamer signs `open_market` from the console, Kora sponsors the fee, and rent comes from the product's share, refunded at close. The program checks the Streamer PDA, the Template rules and V₀ from the vault. The Streamer's 10% fee share is paid at settle. The Crank now only samples.

- [ ] `open_market` succeeds only for a verified Streamer PDA on its own mint
- [ ] A mirrored pair opens both sides or neither
- [ ] At most one Up or down and one pair per Stream at a time
- [ ] Only the registry authority sets the verified flag
- [ ] Opening decides nothing: the Crank can delay, never decide

## Resolution

Merged to Flashstep `integration/solana-game-day` at a921be5.

**Program (`predict-fork`).** `open_market` opens only for a verified Streamer PDA on its own mint:
- The opening Reading must be finalized, non-thin and from the last 600 s.
- The threshold must sit within 5% of that Reading's market cap.
- The menu fixes the window and the price band.
- V₀ comes from the vault.

Only Squads can call `set_streamer`. A mirrored pair's legs check each other in one transaction. A Stream holds at most one Up or down slot and one pair slot, each kept until the end Reading pin. `advance_rent` fronts rent from the rent pool. The 10% Streamer fee is paid by `sweep_fees_split`.

**Console and Crank.**
- `/streamer` has Open now (`game-day/src/streams/open-now.ts`), which builds a v0 transaction for the Streamer to sign with Kora as fee payer. A pair is 1367 bytes, so it needs a lookup table.
- `POST /kora/submit` vets the transaction before calling Kora's `signAndSendTransaction`.
- In `STREAMER_MODE=fork`, the Crank only samples: the fork `/open` plans, and `keeperJob()` is null. The Predict path stays the default.
- `tests/streamer.rs` runs the console-built transactions (fixture `predict-client/test/fixtures/fork-open.json`) against the program.

**Rent per market:**
- 19,836,000 lamports advanced, plus 1,308,480 once per coin for the coin book.
- 7,767,360 refunded by `close_market_accounts`: VaultMarket, LpPosition, vault YES and vault NO.
- 12,068,640 locked forever: Market, the YES and NO mints, the market vault and the fee vault. These classic SPL and Market accounts can't be closed.

**Criteria:** all five done.

**Tests:** all pass after `anchor-1.2.2 build`.
- `cargo test -p predict-fork`: 76 unit, plus 17, 17, 1 and 14.
- predict-client 43, crank 110, game-day 249, account 34 and slate 46, with type checks clean.

**Partial:**
- Pairs answer "not offered" in the console, because the `pairTerms` planner isn't implemented.
- Nothing calls the permissionless `settle` or `settle_position` on the fork yet.
- The Kora request shape is untested against a live node.

**User steps:** `packages/solana/scripts/streamer-markets-user-steps.sh` covers the rent pool, `set_streamer`, the Kora allow-list, the lookup table, fork-mode env and a smoke test.
