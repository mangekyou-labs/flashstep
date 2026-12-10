# Game-day combos

Label: wayfinder:grilling
Type: grilling
Status: closed
Blocked by: 17, 18, 25
Assignee: MrSufferer

## Question

Should a Trader be able to hold one position across several of their Games (a combo), priced by us, backed by the LP vault and settled from Jupiter's onchain `MarketResult` accounts? If so, how does it work? Cover the following:

- How a combo is priced from its legs. Jupiter has no onchain price, so the legs' prices come from its API at the moment of the trade. Who signs or checks that quote, and how stale can it be?
- Whether combos trade on the pm-AMM from [How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md) or are fixed-odds against the LP vault, and how much of the vault one combo may risk.
- How settlement finds each leg's result account. The PDA seed is Jupiter's 32-hex `market_id`, not the API's `POLY-...` id, and it isn't known before settlement. The options are reading it from Position or Order accounts, or letting the settle caller pass the account and having the program check owner, discriminator and seeds.
- What happens when a leg returns Split or Refund, and the timeout when a leg's result account never appears.
- How the screen labels trust: these results are reported by a Jupiter key on an upgradeable program ("settled by Polymarket via Jupiter"), not trustless.
- Whether a combo falls under the legal gate in [Legal posture and eligibility](22-legal-posture-and-eligibility.md) like Stream markets do.

Combos are backed by the LP vault, so they are phase-2 work unless they can run as a Predict market that our crank resolves from the legs' results ([Use Predict or build our own pm-AMM](25-use-predict-or-build-our-own-pm-amm.md)).

[The LP vault](18-the-lp-vault.md) settles up once per game day: the vault only rolls its epoch when every market it backs has settled. A combo must therefore settle within the game day, or the question must say how a late leg is bounded (the Stream-market answer is a permissionless Split after 24 hours). Its risk also has to fit the vault's limits (2% of NAV per market).

Uses the facts in [Can a program read Jupiter's result onchain](19-can-a-program-read-jupiters-result-onchain.md).

## Resolution

Ruled out of scope on 2026-12-07 by grilling. Closed, not resolved on the route.

- **Why out:** a combo means we price football outcomes and the LP vault takes the other side. Leg prices come only from Jupiter's API, so every quote is ours, signed offchain. In-play Polymarket prices move within seconds of a goal, so a Trader faster than our quote picks off the vault, and pricing correlated legs is a sportsbook's job. A fixed-odds football parlay backed by our pool is the clearest sportsbook shape there is: it is worse than Stream markets under the CFTC precedent, adds state gaming law and would need a third legal gate ([Legal posture and eligibility](22-legal-posture-and-eligibility.md)). The startup request asks for one readable view, discovery and clear exposure, not combos.
- **In its place:** a read-only **"what if"** view on [The Game-day screen](06-the-game-day-screen.md). The Trader picks a result for one or more held Games and sees how Exposure changes across every position. It prices nothing and backs nothing.
- **When combos could return:** if Jupiter exposes Polymarket's own combos through its API (every market carries `comboStatus: enabled`, but there is no combo endpoint), they come back as ordinary Game positions held through Jupiter, never as our markets.
- **Fact found, kept for a later effort:** `GET /positions` returns `marketIdHash`, the 32-hex seed of Jupiter's PDAs. Checked onchain on 2026-12-07: `["market_result", hash]` reproduces the known result account `7qB5WK…` and `["market", hash]` equals the position's `market` address. It is not a plain md5/sha256 of the `POLY-…` id, and `/markets/{id}` doesn't return it, so it is known only for markets someone already holds. Recorded in [research/19](../research/19-can-a-program-read-jupiters-result-onchain.md).
