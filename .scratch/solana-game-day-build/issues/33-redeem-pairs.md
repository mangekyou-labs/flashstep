# 33: Redeem YES and NO pairs, and claim after a day

**Source:** [Ticket 17](17-demo-rehearsal.md), hosted run of 2026-12-22. [The spec](../../memecoin-game-day/spec.md), story 65.

**Blocked by:** None (can start immediately)

**Status:** resolved

**Assignee:** MrSufferer

**Skills:** `solana-dev`, `mattpocock-skills:tdd`.

**Why:** the app tells Traders that if a market is never resolved, the only way out is pair redemption: 1 YES + 1 NO redeems for $1. There is no way to do it in the app. The Kora gateway also refuses it, because it sponsors only swaps and claims, so a Trader at zero SOL has no way out at all.

The same Trader has a second dead end. The gateway stops sponsoring a market `CLAIM_GRACE_SECS` after its end pin, 24 hours by default. Predict has no claim deadline, but a Trader at zero SOL who comes back after a day cannot claim.

**What to build:** a **Redeem pairs** action, sponsored like a claim, and a sponsorship window that does not strand Traders.

## Work

- `predict-client`: a `redeem_pair` builder. The instruction is in `idl/pm_amm.json`: `amount: u64`, and the same accounts as a claim. The amount is the smaller of the YES and NO balances, in base units.
- `kora-gateway`: allow exactly that transaction, checked byte for byte like the others, for a market it knows. Refuse zero and any amount above the smaller balance.
- `game-day`: show the action when the Trader holds both sides and the market is past its end pin and unresolved. Say what they get ("Redeem 10.06 pairs for $10.06") and what is left over. Use the same progress and result messages as other trades. Once the market resolves, show Claim instead.
- Hide or replace an old result message when the market's state changes. After settlement the ticket still said "Demo buy confirmed." above Claim.
- Choose the sponsorship window. Recommended: no time limit for claims and redemptions on markets in the jobs file, leaving the per-wallet and demo-wide budgets to bound cost. If a limit stays, the app must show it before the Trader buys.

Redemption leaves an unmatched remainder in the Trader's account. For a stuck market, [ticket 31](31-split-when-a-reading-is-missed.md) is what pays that remainder.

## Acceptance

- [x] Surfpool test against the real Predict program: a Trader at zero SOL redeems pairs on an unresolved market and receives $1 a pair
- [x] Gateway tests cover the allowed redemption, a zero amount, too large an amount, an unknown market and a changed account
- [x] Unequal balances redeem the smaller side and show the remainder
- [x] A claim and a redemption more than 24 hours after the end pin are sponsored, or the limit is shown before buying
- [x] The old result message is gone after settlement
- [x] On Devnet, the Trader `F1NqKzJtMYQoyVSsSvUQMef6okwSNkdw8bDXAqpnhP3S` redeems 10.057135 pairs on market `17979414330001` and keeps 0.394449 YES, unless ticket 31 settled it first

## Progress, 2026-12-22

Built, reviewed and merged to local `integration/solana-game-day`. Not pushed or deployed. The Devnet redemption is the one open step, and the Trader has to click it in the app.

- **Sponsorship window:** none for claims and redemptions. `CLAIM_GRACE_SECS` is gone. The per-wallet and demo-wide budgets bound the cost. Buys and sells still stop at the market's end.
- **Kora 3.1.0 signs `redeem_pair`:** shown by the Kora smoke test on a local Devnet fork, not yet on Devnet. The first run of the new test failed on a buy: Surfpool's `sendTransaction` returned an error about 30 s after Kora signed. Three later runs passed. The cause was not found.
- **Only an ended, unresolved market can be redeemed.** After a result, a claim pays everything.
- **Messages:** a confirmed trade's message goes when the market's state changes. A failed trade's message now also survives closing and reopening the ticket, because it may name a transaction to check.
- **The `state` volume now matters for good:** the gateway knows old markets only from the jobs file, so `docker compose down -v` would strand their Traders.
- **Browser check:** the button, running step, result and remainder were checked at phone width on sample data, not on the hosted app.

**To go live:** rebuild the gateway image and recreate its container with `--force-recreate`, then push and redeploy the Preview. Gateway first, because the old one refuses redemptions.

## Resolution

Redeem pairs works in the hosted app. On 2026-12-23 the Trader `F1Nq…hP3S` redeemed all 10.057135 pairs on market `17979414330001` in `26S5VkjAHiLdA8WiQU9WPc149Hj1KmceVr6hSe78SSKnvFp5s4gW5w9L8y19x1qchs18MLaDCmhnKShDdaY5VPCs`. Demo USDC went from 14.473706 to 24.530841, and 0.394449 YES is left for [ticket 31](31-split-when-a-reading-is-missed.md) to settle. The sponsor paid the 10,000 lamport fee, so Kora 3.1.0 signs `redeem_pair` on Devnet too.
