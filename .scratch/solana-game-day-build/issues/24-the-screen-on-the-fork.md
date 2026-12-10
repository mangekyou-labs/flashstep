# 24: The screen on the fork

**Source:** [the spec](../../memecoin-game-day/spec.md) (phase 2).

**Blocked by:** 13, 22, 23

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the Game-day screen on phase 2 Stream markets. Stream trades pay their fee in USDC through Kora, which fronts about 0.002 SOL rent per token account and gets it back at close; the Trader never sees rent. USDC and Demo USDC merge into one set of totals. A Liquidity provider sees a Liquidity card outside Exposure (shares, last-epoch value, estimated value now labelled as an estimate, fees today, amount at risk, queued actions "executes after today's markets settle"). The settlement label becomes "Settled by Reading", and the Check and top-up UI retire.

- [ ] Closing a token account returns rent to whoever fronted it
- [ ] Liquidity never enters Exposure
- [ ] Shipping it to real money still waits on the legal opinion, the audit and matching eligibility controls; this ticket doesn't lift that gate

## Resolution

Merged to Flashstep `integration/solana-game-day` at `31e4b1f`. The loopback screen buys, sells and claims on a disposable local fork market in test USDC. A confirmed claim pays the Trader and refunds both outcome account rents to the sponsor. The Liquidity card stays outside Exposure and reads Vault shares, last-epoch value, estimated value, amount at risk and queued actions from the validator. Fork markets show “Settled by Reading”. Game Day passed 310 tests, the Predict client passed 45, the Rust fork passed 126, and both TypeScript type checks passed.

Hosted Kora policy and daily Vault fee indexing remain open. The local sponsor and test keys are limited to development. The audit, legal opinion and required eligibility controls still gate real-money access.
