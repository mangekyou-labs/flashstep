# Aggregate an existing layer or port our contracts

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 11, 12
Assignee: MrSufferer

## Question

Do Stream markets run on an existing Solana trading and settlement layer, with the Game-day screen aggregating it (the startup request's "built on top of existing layers": Pumpcade, Kalshi markets on Solana, or whatever [What Solana has live for memecoin Streams](11-what-solana-has-live-for-memecoin-streams.md) turns up), or on our own Solana program rewritten from the Base Readings and Round designs? Which parts of the current Solidity code, its tests and the SE-2 frontend survive, and how does the product stand against Pumpcade?

## Solana skills

solana-dev: programs/anchor.md and programs/pinocchio.md (what rewriting the Round costs), programs/design-patterns.md (market state layout, PDAs, cranks, vault topology), kit/overview.md and frontend.md (what replaces the wagmi/SE-2 wiring under the kept UI).

## Resolution

Resolved 2026-11-17 by grilling.

- **Split by market kind.** Stream markets run on our own Anchor program, rewritten from the Base Reading and Round designs. The Game is aggregated through Jupiter's Prediction API. The Game-day screen reads positions from both by the Trader's Solana pubkey. Aggregating Pumpcade is not possible: no published IDL, trading needs its Privy/SIWS session and its permissioned contest token, and it runs on devnet. Its public read API could show its markets but not trade them.
- **Only markets that keep the settlement rule show as Stream markets.** Pumpcade's markets stay off the screen even if it reaches mainnet with real money: a trusted settler signs a spot read at close. The Game is the one position settled by someone else, and the screen labels how each position settles ("Settled by Reading", "Settled by Polymarket").
- **Why a Trader picks us over Pumpcade**, in this order: (1) nobody decides the result: a TWAP Reading of the pool, not a backend signing one spot read at close; (2) real money that stays the Trader's, not a contest token its issuer can freeze or move; (3) one screen for every open position across several Streams plus the Game; (4) live on mainnet, where Pumpcade is dormant on devnet (last activity 2026-09-22). The spec also names what Pumpcade does better and what we take from it (chat-native entry through the Pump.fun chat command and a Chrome extension, embedded wallets, leaderboards and contests, its breadth of sources); those feed the onboarding and sharing fog, not this ticket.
- **Pumpcade's sports coverage is a threat to the Game.** It settles sports from Sportradar, Polymarket and Kalshi, so [How the Game works](07-how-the-game-works.md) must say why a Trader holds the Game through us.
- **Where the build lives:** the Flashstep repo (`mangekyou-labs/flashstep`), as a new Anchor workspace plus a Kit 8 frontend package that carries over this repo's prototype UI. This repo stays the Base/challenge record.
- **What survives:** as listed in [The program and frontend stack on Solana](12-the-program-and-frontend-stack-on-solana.md). The Foundry fuzz and invariant tests carry over as a list of **properties** to re-prove in proptest and Trident against the Rust math crate, not as a line-by-line port. Properties tied to Uniswap ticks and `observe()` are dropped until [How a Reading works on Solana](10-how-a-reading-works-on-solana.md) decides the Reading source.

Pumpcade findings, correcting ticket 11: [research/04-pumpcade-mainnet-and-resolution.md](../research/04-pumpcade-mainnet-and-resolution.md). The user believes Pumpcade has real-money mainnet markets and trustless resolution; the research found neither (only a mainnet PUMPCADE token, about $15.8M market cap). Revisit if a source turns up.
