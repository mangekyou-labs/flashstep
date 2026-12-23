# 32: Return the outcome account rent to the sponsor

**Source:** [Ticket 17](17-demo-rehearsal.md), hosted run of 2026-12-22.

**Blocked by:** None (can start immediately)

**Status:** resolved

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

- [x] Surfpool test against the real Predict program: a Trader at zero SOL buys and claims, ends at zero, and the payer is down only network fees
- [x] Rent for an account the Trader funded stays with the Trader
- [x] The gateway refuses a wrong amount, another recipient, an extra transfer, and the transfer on a buy or sell
- [x] The simulated amount shown to the Trader matches the Demo USDC paid
- [x] The Kora smoke test passes with the pinned Kora version
- [x] One hosted Devnet claim shows it, with the signature recorded in ticket 17

## Progress

2026-12-23, branch `ticket/32`:

- **How the gateway knows who paid:** it reads the transaction that created each account from the chain, and compares its fee payer with `KORA_PAYER`. No record of its own: a co-signed transaction may never land, and the chain also covers restarts and accounts opened earlier. If the history does not say, the rent stays with the Trader and the gateway logs it. Details in `packages/kora-gateway/README.md`, "Rent a claim gives back".
- The browser asks the gateway for the amount with a new method, `getClaimTerms`, so the two cannot disagree. Deploy the gateway and the app together.
- **A leak found on the way:** the old claim always created both outcome accounts at the sponsor's expense, so sending a claim again could open new ones and hand their rent to the Trader. A claim now creates only the missing ones, and is refused when neither exists.
- **What stays lost, measured on Devnet:** 1,508,950 lamports per Trader per market whose position is lost, abandoned, or sold without a claim. So far the payer funded 4 outcome accounts on 2 markets (3,017,900 lamports): 2 were claimed under the old rules and 2 are still open.
- The rent reader run against real Devnet history gives 1,508,950 for the Trader's open accounts on the market of ticket 31.
- **Found in review:** anyone could block a zero-SOL Trader's claim by sending 1 lamport to their outcome account, because a wallet cannot end between zero and its rent minimum. In that case the refund leaves the Trader that minimum.
- **Still possible:** a Trader can empty and close an outcome account themselves and keep its rent. Only the gateway's budgets limit that.

## Resolution

A sponsored claim gives the outcome account rent back to the Kora payer, in the same transaction. Shown on the hosted demo on 2026-12-23, on market `17980226720003`, in [`4LwHdD7M…`](https://explorer.solana.com/tx/4LwHdD7MbVzsW7hgEan2PnUHYzQ3oFgjq39ZwFZyU2aYHQWGUxBu3L4xg4AW1JP5ZerF8wsv1HvQXrhtmgC6fhRV?cluster=devnet): the payer went from 2,995,373,150 to 2,996,872,100 lamports (1,508,950 rent back, less the 10,000 lamport fee). The Trader stayed at 1,508,950 lamports, rent kept from a claim before this change, and was paid $9.48257 Demo USDC for 9.48257 YES. Ending at zero SOL is shown by the Surfpool and Kora smoke tests.

The app, gateway, Crank hosts and heartbeat board were deployed together from `9766906`.
