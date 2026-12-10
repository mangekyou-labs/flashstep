# Stream markets trade on a dynamic pm-AMM backed by an LP vault

Stream markets on Solana trade against a dynamic pm-AMM (Paradigm's prediction-market AMM, Moallemi and Robinson, 2024) funded from a shared LP vault of Liquidity providers' USDC, not on the pari-mutuel Pot of [ADR 0003](0003-creator-markets-use-a-pari-mutuel-pot.md). This reverses the Pot choice the memecoin-game-day map made for Stream markets on 2026-11-19.

ADR 0003 rejected an AMM because a curve that only reprices on trades gets picked off by anyone watching the chart, draining a seed that nobody wanted to fund. The pm-AMM is built for this case: a binary outcome with a known expiry whose likelihood drifts like a random walk. Its dynamic form shrinks liquidity as the square root of time left, so the loss to informed traders is spread evenly over the market's life instead of piling up near expiry. That loss becomes a cost to price with fees, not a reason to give up the AMM. The seed now has a funder: Liquidity providers, paid in fees.

We took the reversal because the map was redrawn around the startup request's fan following several live games. That fan needs **Exposure** that's easy to read. A Pot position has no value until it settles and can only be withdrawn for a fee before the Cutoff. An AMM position has a live price and can be sold at any time, the same as a Game position on Jupiter.

## Considered Options

- Keep the Pot (ADR 0003): safe, with no curve maths, but no mark value and no exit, and the screen's two kinds of position behave differently.
- A constant-product or LMSR AMM: neither accounts for the outcome's drift towards expiry, so Liquidity providers lose most in the final minutes.
- An AMM under the Games: impossible, because Jupiter's keepers fill on Polymarket's order book.

## Consequences

- **Pot**, **Pot cap** and **Withdrawal** retire for Stream markets. A **Liquidity cap**, sized by the same rule about what it costs to move a Reading, caps how much the LP vault puts behind one market.
- Readings, refunds for Tie and thin data, and permissionless settlement stay as before (ADR 0005).
- **Refunds become a Split (2026-12-05).** AMM shares are fungible, so there is no stake to hand back. Tie, thin data and Expired pay 50¢ per YES or NO share, the same as Jupiter's `Split`, and holders take the difference from what they paid. Set by the map's How Stream markets trade on the pm-AMM ticket.
- **Phased build (2026-12-04).** For the grant demo, Stream markets run on Predict (`sparkfun-labs/pm-amm`, MIT, unaudited) on devnet as it is. Our crank creates each market, so it holds that market's resolution authority, and it resolves the market from the Readings. Until phase 2, this breaks ADR 0005's "nobody reports": the result is reported by our key and is labelled that way. Predict's 2% fee goes to its DAO and to us as the market's creator, not to Liquidity providers, and there is no LP vault. After the grant, a fork of Predict settles from Readings inside the program, pays fees into the LP vault, enforces the Liquidity cap, and is audited before real money. See the map's Use Predict or build our own pm-AMM ticket.
- Fee size, the trading window around Readings, how the vault spreads across markets and what Liquidity providers earn are set by the map's pm-AMM and LP vault tickets.
- **The LP vault settles up once per game day (2026-12-05).** Its shares are never marked to open markets. Deposits and withdrawals queue until every market the vault backs has settled, then execute at a NAV that is plain USDC. This trades a wait of up to a day for Liquidity providers against share-price manipulation through thin pools. The fee splits 80% to the vault and 20% to the product. See the map's The LP vault ticket.
