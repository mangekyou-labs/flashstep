# 21: The Predict fork: open time, Cutoff, Split, settled from Readings

**Source:** [the spec](../../memecoin-game-day/spec.md) (phase 2).

**Blocked by:** 02

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** a fork of Predict's MIT code in which nobody reports a Stream market's result. It takes an explicit open time and Cutoff, settles permissionlessly from the Readings program's two Readings (YES, NO, or Split on a Tie or thin data), lets anyone call Split 24 hours after the end Reading (Expired), charges a flat fee set per market (5% default), and drops the global DAO fee account. Not deployed with real money: the audit and legal gate come first.

- [ ] Predict's 266 existing tests stay green, adjusted only where behaviour deliberately changed
- [ ] LiteSVM properties: no swap before open or after the Cutoff; `min_output` enforced net of fee; a Split pays exactly 50¢ a share; payouts never exceed the vault
- [ ] Settle reads only the Readings program's accounts; no `report` path exists
- [ ] Trident invariants for solvency
- [ ] Measured compute units are recorded; Pinocchio only if they demand it

## Resolution

Merged to Flashstep `integration/solana-game-day` at 1dda696. The new program `packages/solana/programs/predict_fork` is forked from sparkfun-labs/pm-amm at d5b407b, MIT licence kept. Settle reads only finalized Readings (owner, market, pinned_at and PDA all checked), and the IDL has no report or resolve instruction. Tests: 64 unit tests, 17 in LiteSVM, and a stateful proptest that payouts never exceed the vault. Compute units: the seed deposit is about 394k, so clients must set the CU limit. **Partial:** Predict's ts-mocha suites weren't ported, because they need a validator and mostly cover features removed on purpose (group, vault, bet, authority resolve); its Rust unit tests for the kept code pass. Trident isn't installed, so the solvency invariants run as a proptest, and a Trident harness is still to do. Dropped: group, vault and bet markets, Metaplex metadata, and the DAO fee account (fees now go to a per-market `fee_vault`).
