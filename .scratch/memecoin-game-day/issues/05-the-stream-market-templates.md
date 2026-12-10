# The Stream market Templates

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 04, 10
Assignee: MrSufferer

## Question

Which Templates can a Streamer open, and how does each one trade and settle? Cover the question shapes (for example "$COIN up or down in the next N minutes", "$COIN above X market cap when the Stream ends"), the lengths, AMM versus pari-mutuel Pot ([ADR 0003](../../../docs/adr/0003-creator-markets-use-a-pari-mutuel-pot.md)), who seeds liquidity or opening stakes now that there is no Payer, the stake cap against pool depth, and Tie, Unmatched and outage refunds.

## Solana skills

solana-dev: programs/design-patterns.md (one account per market versus per position, parallel writes during a busy Stream), security.md (refund and payout paths), tokens.md (SPL Token versus Token-2022 vaults).

## Resolution

> **Superseded in part on 2026-11-20** by [Realign the map with the startup request](15-realign-the-map-with-the-startup-request.md): Stream markets trade on a dynamic pm-AMM backed by the LP vault ([ADR 0006](../../../docs/adr/0006-stream-markets-trade-on-a-dynamic-pm-amm.md)), not the Pot. The Pot, the opening-empty rule, Withdrawal with its exit fee and the Pot cap below are replaced; [How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md) redecides them, keeping the manipulation-cost rule as the Liquidity cap. The Templates, Readings, refund cases and USDC on classic SPL Token stand.

Resolved 2026-11-19 by grilling.

- **Pot for every Template.** Stream markets settle on the pari-mutuel Pot of [ADR 0003](../../../docs/adr/0003-creator-markets-use-a-pari-mutuel-pot.md), unchanged. A Pot is still a prediction market: Traders stake against each other, and each side's share of the Pot is the live chance. *Considered and rejected:* an AMM for Up or down. If trading stops at the Cutoff, the price sits near 50% and the AMM adds nothing. If trading runs through the Window, nothing reprices it between Samples, so chart-watchers drain its seed. That seed has nobody to fund it either (no Payer, the Streamer never funds), and it is exposed to the same cheap 15-second price push as the Pot. Trading with an exit lives on the Game.
- **Two Templates**, both binary:
  - **Up or down**: "$COIN higher in N minutes?" Staking for 1, 2 or 5 minutes. Start Reading at the Cutoff, end Reading after a Window of 1, 5 or 15 minutes.
  - **Above a market cap**: "$COIN above $X market cap at HH:MM?" The threshold comes from a menu relative to the market cap at open: −50%, −20%, +20%, +50%, 2×, rounded to a readable figure. The end time is at most 2 hours out, and the Cutoff is at least 5 minutes before it. Only offered for coins whose mint authority is revoked (ticket 10).
  - The Streamer may bring a Cutoff forward, never push it back.
  - Left out: "touches X before T" (Samples exist only in lookbacks, so nothing sees the price in between), multi-outcome price bands (they split thin Pots), and "when the Stream ends" (the program can't see a Stream end, so it uses a clock time).
- **No opening stake.** Markets open empty. The chance shows "—" until both sides hold stake. The Streamer may stake like any Trader, inside the same Pot cap.
- **Withdraw before the Cutoff.** A Trader may pull their stake out before the Cutoff, minus an exit fee that stays in the Pot. Its size is set in [The money](09-the-money.md). After the Cutoff nothing moves.
- **Pot cap, not a per-Trader cap.** Capping each Trader fails because one person can use many wallets. Moving a Reading costs roughly the round-trip fee on the buy needed to push the price: about 0.012 × Q × d, where Q is the venue's quote reserve and d is the move needed. That is tiny: about 0.06 SOL to swing Up or down on a 100 SOL pool. So **Pot cap = 1.2% × Q × d**:
  - Q is the virtual quote reserve while the coin is on the curve.
  - d is 5% for Up or down, and the threshold's distance for Above a market cap.
  - Q and the opening market cap come from a Reading taken when the market opens, not one spot read, so a one-slot pump can't inflate the cap. The cap is converted to USDC with the Pyth SOL/USD price posted at that Reading, then fixed for the market's life.
  - A Template isn't offered for a coin where its cap comes out under $5 (Jupiter's minimum). For Up or down that means a quote reserve of about 45 SOL or more.
  - The upshot: Up or down is a low-stakes Template. Above a market cap carries the real money, and its cap grows with the threshold's distance.
- **Refunds, all fee-free:** Tie; Unmatched (one side empty at the Cutoff); thin data (ticket 10's under-count or coverage gap, including a frozen mint or a missing canonical pool); Expired (nobody settles within 24 hours of the end Reading, after which anyone may refund). A Streamer can't cancel a Taken market.
- **Money and accounts.**
  - Pots are in USDC on classic SPL Token, the Game's currency, so the screen shows one balance. Token-2022 is not accepted, which keeps transfer hooks and fee extensions out of the vault.
  - Readings stay in SOL inside the program.
  - Each market gets a Market PDA holding the Pot totals, one vault PDA, and one Position PDA per Trader. Every stake write-locks the Market account; at about 30k CU per stake the per-account block limit allows about 400 stakes per slot. Claims are pulled by each Trader.

Properties to re-prove in Rust: the Pot never exceeds its cap; a withdrawal before the Cutoff returns stake minus the exit fee and leaves the fee in the Pot; nothing moves after the Cutoff; every refund case returns each stake in full; payouts plus refunds never exceed the vault.
