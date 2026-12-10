# 02: Samples and a median Reading on a forked pool

**Source:** [the spec](../../memecoin-game-day/spec.md); [ADR 0005](../../../docs/adr/0005-crank-recorded-samples-and-a-median-reading.md).

**Blocked by:** 01

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the Readings program and its maths. An allowlisted crank key writes a Sample of a coin's price at one slot, read from the Pump.fun bonding curve while it isn't `complete`, then only from the canonical PumpSwap pool derived from the mint. A Reading pinned to a time is the median of the Samples in `[T − 30s, T]`, flagged thin when it has fewer than about 20 Samples or an empty 5-second slice. Market cap = Reading × the mint's supply, read per mint. Proven in LiteSVM, and against a real curve and a graduated pool on a Surfpool mainnet fork with time travel. Deploying is left to the user.

- [ ] Only keys on the `GlobalConfig` crank allowlist write Samples; only the Squads 2-of-3 changes the allowlist, and every change emits an event
- [ ] At most one Sample per slot per Reading; a duplicate is dropped, not an error that breaks the other host
- [ ] Readings are write-once; a closed Reading refunds its rent and can't be reopened with different Samples
- [ ] The median and the thin/coverage rule live in the maths crate and are proptested (carried over as properties from the Foundry Reading fuzz suites, not ported line by line)
- [ ] Side pools on any DEX are rejected; a coin whose mint authority isn't revoked has no market cap Reading
- [ ] A fork test carries one market across graduation: Samples from the curve, nothing in the gap, then the canonical pool
- [ ] The Pyth SOL/USD price posted at the pinned time is stored beside the Reading

## Resolution

Merged to Flashstep `integration/solana-game-day` at 7c37ab3. The Readings program has a GlobalConfig with an authority and up to 8 Crank keys (`set_crank` emits `CrankChanged`), and takes one Sample per slot within a 30 s lookback. It accepts only the mint's own bonding curve or its canonical PumpSwap pool. `finalize_reading` checks Pyth SOL/USD within 30 s. The median and the thin rule are in `game-day-math` under proptest. Tests: 12 in LiteSVM and 3 on a Surfpool mainnet fork. Deviation: Samples live in a separate `SampleLog` that `close_samples` closes and refunds, while the small `Reading` stays forever so a (market, pinned time) pair can't be reopened. User steps: mint a program ID per cluster, then call `initialize_config` with the Squads vault in the same step as the deploy (the first caller names the authority), and add the Crank keys.
