# How the screen stays live

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 26
Assignee: MrSufferer

## Question

Given [Live data under Jupiter's limits](26-live-data-under-jupiters-limits.md), how does the Game-day screen get each kind of live data, and how fresh is each? Cover the following:

- For prices, scores, a Trader's Game positions, Stream market prices and positions, Reading Sample progress and countdowns: the source, push or poll, and the refresh target the screen promises.
- What runs on our server (a cache, a fan-out WebSocket, an indexer) and what the browser reads directly, given the Jupiter key can't be in the browser and the proxy rules in [Legal posture and eligibility](22-legal-posture-and-eligibility.md).
- How the screen shows that data is stale or a source is down, beside the existing "Crank delayed" banner ([Running the crank](14-running-the-crank.md)).
- How the two clusters in phase 1 (devnet Predict, mainnet Readings) are read without confusing a Trader.
- The cost at 100 and 1,000 concurrent Traders.

## Solana skills

solana-dev: frontend.md and kit/overview.md (subscriptions, batching reads).

## Resolution

Resolved 2026-12-07 by grilling, from [Live data under Jupiter's limits](26-live-data-under-jupiters-limits.md).

- **Game prices and scores come only from Jupiter**, through a server cache: every 5 s for Games that are live or held, every 30 s for upcoming ones, every 5 min for the Slate list. Polymarket's public WebSockets are not used: its Terms likely catch a fintech redistributing its data, and Jupiter's price is the one an order fills against. Polymarket's data clause joins Known risks item 5, and the written request to Jupiter asks whether its display OK covers Polymarket-sourced data ([Legal posture and eligibility](22-legal-posture-and-eligibility.md)).
- **A Trader's Game positions come from chain**: their Jupiter Position accounts (owner filter), with mark value = contracts × cached price. Jupiter's `/positions` is called on load and after each trade, sell or claim, for cost basis, fees, `claimable` and markets not yet cached. "Awaiting Polymarket → Claimable" flips when the leg's `MarketResult` (derived from the position's `marketIdHash`) appears. Jupiter calls scale with trades, not with watchers.
- **Stream markets, Readings and countdowns come straight from chain**: Predict market accounts on devnet and Reading/Sample accounts on mainnet by RPC subscription. Countdowns use the browser clock against onchain timestamps, corrected by a server time offset taken on load. The Check's live Sample progress uses the same subscription.
- **Server:** one long-running **Slate service**, not serverless, separate from the Crank service. It polls Jupiter, pushes one SSE stream per browser (Slate, prices, scores, staleness), serves cached JSON for a 5 s polling fallback, and is the Jupiter proxy with the order, eligibility and OFAC checks.
- **Who holds chain subscriptions:** in the hackathon demo (under ~100 Traders) the browser subscribes directly with our domain-restricted Helius key. At launch the Slate service holds one `programSubscribe` each on Jupiter's Position accounts, Predict's markets and the Readings program, filters to connected Traders and fans out over the same SSE stream, so a browser opens one connection. LaserStream gRPC only if that subscription falls behind, measured at launch.
- **Freshness promised:** Game prices and scores 5 s; positions, Stream prices and Stream positions within one slot; countdowns per second. Past twice its target a price greys with "as of 0:14"; one thin banner per source that is down ("Game prices delayed", "Scores delayed"), stacked with "Crank delayed". A Game can't be bought on a cached price older than 30 s; the ticket always re-quotes from Jupiter at build time with the 2% slippage limit.
- **Two clusters:** the Trader never sees the word. Each transaction names its chain (`solana:mainnet` / `solana:devnet`) through Wallet Standard; the Demo badge and the Demo USDC/USDC split mark the difference; explorer links go to the right cluster. A wallet that can't sign devnet gets "Your wallet doesn't support the demo network" and a pointer to the embedded wallet.
- **Running cost (estimates from published prices):** demo about $85 a month (Jupiter Developer $25, Helius Developer ~$49, a small host ~$10–20); launch at 1,000 Traders about $600 a month (Jupiter Developer or Launch $25–100, Helius Business $499, host ~$50), paid from the product's fee share in phase 2 like the Crank.

Feeds [The Game-day screen](06-the-game-day-screen.md): the staleness greying, source banners and the devnet-unsupported message.
