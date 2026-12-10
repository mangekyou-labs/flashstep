# Realign the map with the startup request

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

The map had drifted from the startup request it started from (Kyle Samani, "Game-day mode for prediction markets": a fan following several football games with positions open, one live view of them, discovery tied to their interests, and Exposure that's easy to read). It had become memecoin Streams with one curated Game, and it had rejected an AMM. The user asked to steer the map back towards the request and to put an AMM, or a pricing and LP-reward mechanism, somewhere it earns its place. What is the new destination, where does the AMM go, and what happens to this map?

## Resolution

Resolved 2026-11-20 by grilling.

- **Sports first.** Several Games per game day are now the main story. A Trader holds positions across the matches they follow, all traded and settled through Jupiter's Prediction API. Memecoin Streams stay as a second kind of live event on the same screen. They are where our own markets live, settled from Readings with nobody reporting.
- **A Slate, not one Game.** Each game day offers every Jupiter football event in a set of leagues we configure. A Trader **Follows** teams or leagues. The screen shows followed Games plus any Game they hold a position in. Discovery ranking is its own ticket. This replaces "one curated Game" in [How the Game works](07-how-the-game-works.md); its buy, sell and claim flow, labels, states and read-only regions stand.
- **The AMM goes on Stream markets.** A dynamic pm-AMM replaces the Pot, funded by a shared **LP vault** whose Liquidity providers earn fees ([ADR 0006](../../../docs/adr/0006-stream-markets-trade-on-a-dynamic-pm-amm.md)). This reverses the Pot choice in [The Stream market Templates](05-the-stream-market-templates.md); its Templates, Readings, refunds and USDC choice stand. The Pot cap's rule about manipulation cost carries over as the **Liquidity cap**. Why: an AMM gives every Stream position a live mark value and an exit, which the request's "Exposure easy to understand" needs, and the pm-AMM prices the chart-watcher loss that sank the AMM in ticket 05 instead of ignoring it. An AMM can't sit under the Games, because Jupiter fills on Polymarket's book.
- **Combos are fog.** A Game-day combo across a Trader's Games, backed by the LP vault and settled from Jupiter's onchain result, waits on research into whether a Solana program can read that result.
- **Legal and eligibility become tickets**, as the request asks: research first, then a grilling on our posture.
- **Changed in place, not a fresh effort.** Renamed to *Solana game day*; the directory keeps its name. Glossary: new **Slate**, **Follow**, **Exposure**, **Liquidity provider**, **LP vault**, **Liquidity cap**; **Game** and **Stream market** sharpened; **Pot cap** and **Withdrawal** retired for Stream markets.
