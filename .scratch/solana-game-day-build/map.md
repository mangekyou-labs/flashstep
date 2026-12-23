# Solana Game Day build

## Destination

Implement the [Game-day screen on Solana spec](../memecoin-game-day/spec.md) on Flashstep’s `integration/solana-game-day` branch. The [planning map](../memecoin-game-day/map.md) records the product decisions that led to the spec. The issue files record the build dependencies and earlier resolutions.

## Decisions so far

- [26](issues/26-deployable-rehearsal-stack.md) packages the rehearsal backend: Account and Slate on Render free, and the stateful Streamer, Crank hosts and Kora gateway under compose on the operator machine.
- [25](issues/25-kora-authorization-gateway.md) adds the Kora authorization gateway, which sponsors only byte-exact Predict buy, sell and claim transactions for current Stream markets.
- [27](issues/27-configurable-demo-collateral-mint.md) makes the Demo USDC mint configured on both the Crank and the browser, so Phase 1 uses the `pm-amm.xyz` faucet mint `8m8V…`.
- [15](issues/15-sharing-and-deep-links.md) adds anonymous share cards and region-aware deep links, with a device check remaining for the rehearsal.
- [16](issues/16-streamer-overlay-short-links-and-copy-for-chat.md) adds the broadcast overlay, short links and wallet-linked first touch, with native OBS verification pending.
- [18](issues/18-launch-scale-live-data.md) shares Solana subscriptions over Slate SSE and falls back to browser subscriptions, with LaserStream deferred pending production measurements.
- [20](issues/20-game-day-recap-and-streamer-attribution-stats.md) adds anonymous recaps and first-touch stats backed by validated, operator-supplied confirmed history.
- [24](issues/24-the-screen-on-the-fork.md) exercises fork trades, rent refunds and Vault reads on a local validator, with the real-money gate still closed.
- [28](issues/28-synthetic-streamer-service.md) adds an operator-only, Devnet-only synthetic Streamer, off by default, whose markets are named as rehearsals on chain.
- [29](issues/29-synthetic-streamer-screen.md) labels those rehearsal markets on every screen and keeps them off verified Streams.
- [31](issues/31-split-when-a-reading-is-missed.md) finishes a missed Reading late, from a signed Pyth price recovered from Solana's own history, so the market ends in a Split or keeps its real result.
- [32](issues/32-sponsor-rent-refund.md) makes a sponsored claim give the outcome account rent back to the Kora payer, reading who paid for each account from the chain.
- [33](issues/33-redeem-pairs.md) lets a Trader at zero SOL redeem YES and NO pairs on an ended, unresolved market, and removes the time limit on sponsored claims.
- Integration review at `996712f` connected Phase 1 Stream trades to devnet Predict, made Check recompute finalized Readings from on-chain SampleLogs, and made Split top-up retries reconcile finalized transactions before reissuing payments. The [demo rehearsal](issues/17-demo-rehearsal.md) records the operator inputs and live checks.

## Current frontier

- 2026-12-22: [28](issues/28-synthetic-streamer-service.md) and [29](issues/29-synthetic-streamer-screen.md) are merged locally, so [17](issues/17-demo-rehearsal.md) can rehearse a hosted trade without a broadcast once the new build is deployed.
- 2026-12-10: tickets 25, 26 and 27 and the review fixes are merged and pushed at Flashstep `7e46de5`. The next step is operator provisioning for [17](issues/17-demo-rehearsal.md): Render for Account and Slate, the compose stack on the operator machine behind HTTPS, a funded Kora payer, Privy identity tokens, Readings and Mainnet RPC, then the Vercel Preview env.

- [17](issues/17-demo-rehearsal.md) is ready for the operator-led rehearsal and the hosted environment is awaiting provisioning. The mirrored-pair opener retries venue reserve capture for 30 seconds after the opening pin. The Privy/Kora rehearsal page checks the signed-in wallet in the Wallet Standard registry and verifies both signatures on the original v0 message. The live zero-SOL Stream trade, mobile and OBS checks, region checks, signed trades and claims, provider costs, and Jupiter written-OK status remain outstanding.
- Flashstep `3042920` merged Phase 1 sponsorship with 602 regular tests, five workspace type checks, and the Game Day production build passing. An independent offline Surfpool run passed all four tests. The Trader stayed at zero SOL through buy and sell, then claimed from zero and received 4,078,560 lamports in Predict outcome account rent. The hosted checks require the policy-gated Kora endpoint and the upstream Predict faucet configured without its optional SOL drip. [Sponsorship preflight and rehearsal record](issues/17-demo-rehearsal.md#rehearsal-preflight)
- Chrome QA verified the read-only live Games feed, Follow after reload at phone width, and test-USDC buys, sells, and claims on the loopback fork. The next rehearsal step uses the hosted Privy and Kora configuration, mainnet Readings, and devnet Predict. [QA evidence](issues/17-demo-rehearsal.md#local-preflight-results)
