# 03: The Crank samples live lookbacks

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 02

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the Sampler role of the Crank service. For each scheduled lookback it sends a Sample every slot as a v0 transaction to two staked (SWQoS) RPCs, with a priority fee at the 75th percentile of recent fees on the written accounts and a hard cap per Reading, no Jito. It posts Pyth SOL/USD at the pinned time. The sampler key lives in Solana Keychain and only pays fees. On the screen, a Stream card shows live "Samples 41 / ≥20 · slices 5/6" progress read from the Reading account over a chain subscription.

- [ ] Run against a Surfpool fork, a 30 s lookback ends with a non-thin Reading
- [ ] A late transaction lands in another slot and is recorded with that slot, never with a wrong price
- [ ] Killing one RPC mid-lookback still produces a Reading
- [ ] No keypair file sits on the host
- [ ] The Stream card's Sample progress updates within one slot, through the screen model

## Resolution

Merged to Flashstep `integration/solana-game-day` at ca72b09. New `packages/crank-service` (Sampler: v0 Samples every slot to two RPCs, p75 priority fee with a hard cap per Reading, Keychain signer, no Jito) and `packages/game-day/src/readings` (`watchReadingProgress` chain subscription, `sampleLine` through the screen model). All five criteria done: a 30 s lookback on a Surfpool mainnet fork ends in a non-thin Reading; a late transaction is recorded with its landing slot and price; killing one RPC at 16 s still finalizes the Reading; no keypair file (source-scan test, keypair configs refused, memory backend needs `CRANK_ALLOW_MEMORY_KEY=1`); Stream card progress updates in one step. Tests: `yarn test` (16), `yarn test:fork` (2, about 60 s, needs network and `anchor-1.2.2 build` output), `yarn check-types` in crank-service, and `yarn vitest run` in game-day (54). **Caveats:** the fork test uses a stand-in Pyth account at the pin, and posting a fresh Hermes update isn't built (only the sponsored feed source). `watchReadingProgress` isn't wired into `LiveGameDay` yet, since no live Streams exist until the Predict tickets; NOTES.md says how. Set `SURFPOOL_FORK_RPC` to a private RPC to avoid public-RPC rate limits stalling the fork test.
