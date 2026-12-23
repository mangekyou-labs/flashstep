# 32: Return the outcome account rent to the sponsor

**Source:** [Ticket 17](17-demo-rehearsal.md), hosted run of 2026-12-22.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Assignee:** MrSufferer

**Skills:** `solana-dev`, `mattpocock-skills:tdd`.

**Why:** the Kora payer funds the Trader's YES and NO accounts on the first buy, and Predict's claim closes them to the Trader. Measured on Devnet: 2 × 754,475 = 1,508,950 lamports paid by `4AMSDPU8xAuy2dtxymgjNRyi8AXxawZh5Y1R6JWP2Juq` in `2XC82rgg…`, then credited to the Trader in `4sfh3qrm…` (full signatures in ticket 17). The sponsor loses that much per Trader per market. Anyone with several accounts can collect it, limited only by the gateway's budgets. The Trader also stops being at zero SOL.

**What to build:** a sponsored claim that gives the rent back to the Kora payer, in the same transaction.

## Preferred design

Add one System transfer from the Trader to the payer after `claim_winnings`, for the rent that claim releases. The Trader already signs the claim, and the claim credits the lamports first, so a Trader at zero SOL can pay it. Predict is a third-party program and does not change.

- The amount is the lamports held by the YES and NO accounts that this claim closes, read just before building. Do not hard-code it: rent differs between clusters and has changed.
- Only take back what the sponsor paid. If the Trader funded an account, that rent is theirs. Decide how the gateway knows (for example its own record of the accounts it created, kept across restarts) and write the choice down. When it does not know, leave the rent with the Trader.
- The gateway keeps its exact-match rule: it rebuilds the claim with the same builder and allows this one transfer, to its own payer only, for the amount it computed. `fee_payer_policy` still forbids the payer to send SOL.
- The Trader's balance must never end below where it started.

The fork handles this differently, by making the payer the close authority (`predict-client/src/fork-trade.ts`). Do not copy that to Predict without proof: Predict's claim closes the accounts as the Trader, which fails once someone else holds the close authority.

Selling a whole position leaves empty accounts open until a claim, and a losing or abandoned position may never be claimed. Measure what that costs and record it. Recovering it is a separate ticket.

## Acceptance

- [ ] Surfpool test against the real Predict program: a Trader at zero SOL buys and claims, ends at zero, and the payer is down only network fees
- [ ] Rent for an account the Trader funded stays with the Trader
- [ ] The gateway refuses a wrong amount, another recipient, an extra transfer, and the transfer on a buy or sell
- [ ] The simulated amount shown to the Trader matches the Demo USDC paid
- [ ] The Kora smoke test passes with the pinned Kora version
- [ ] One hosted Devnet claim shows it, with the signature recorded in ticket 17
