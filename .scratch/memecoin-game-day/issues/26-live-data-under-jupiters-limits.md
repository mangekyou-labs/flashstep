# Live data under Jupiter's limits

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

What does it take to keep the Game-day screen live for many Traders at once, and which sources can carry each kind of data? Find facts, don't decide. Cover the following:

- **Jupiter's limits today:** rate limits per key tier on the Developer Platform, including any paid tier above Developer; whether limits are per key or per IP; whether Jupiter offers any push channel (WebSocket, SSE, webhook) for prediction prices, scores, orders or positions.
- **Request budget:** for a Slate of about 30 Games, 100 and 1,000 concurrent Traders, and one score poll every 5 s, how many requests a server cache needs per second. Separate the shared calls (`/events`, `/events/scores` in batches of up to 100, `/markets`, `/orderbook`) from the per-Trader ones (`/positions?ownerPubkey=`, `/orders/status`).
- **Polymarket's public feeds as a price source:** Jupiter's markets carry `clobTokenIds` and `conditionId`. Can Polymarket's public CLOB market WebSocket stream those prices to us without Jupiter's limit, how close is it to Jupiter's `buyYesPriceUsd`/`sellYesPriceUsd` (Jupiter adds its fee), and what are its terms and connection limits? Same for Polymarket's sports WebSocket for scores.
- **Positions without polling Jupiter:** can a Trader's Jupiter positions be read from chain (the program's Position accounts by owner, `getProgramAccounts` filters, or `accountSubscribe`/`programSubscribe`) so per-Trader polling of `/positions` isn't needed? Note what the onchain Position holds versus the API's mark value and P&L.
- **Solana side:** the screen reads Predict markets on devnet and Reading accounts on mainnet. What public and paid RPC WebSocket limits apply (subscriptions per connection, connections per IP), and when do Geyser/gRPC (Yellowstone, Helius LaserStream or similar) or an indexer become necessary?
- **Side check:** whether Jupiter's Prediction API has any integrator or referral fee for third-party apps. The docs show only protocol and venue fees, and positions carry `integratorFeeUsd`. If there is one, it changes [The money](09-the-money.md).

Uses [A sports Game reachable from Solana](13-a-sports-game-reachable-from-solana.md), [The program and frontend stack on Solana](12-the-program-and-frontend-stack-on-solana.md) and [Running the crank](14-running-the-crank.md). Findings go in `research/26-live-data-under-jupiters-limits.md`.

## Solana skills

solana-dev: frontend.md and kit/overview.md (RPC subscriptions, `getProgramAccounts` filters), plus its RPC provider notes.

## Resolution

Jupiter limits are per organisation: Keyless 0.5 rps, Free 1, Developer 10 ($25), Launch 50 ($100), Pro 150 ($500). No push channel exists for prediction data, so everything is polled. A server cache for 30 Games at a 5 s refresh costs about 1 to 3 rps and does not grow with Traders; polling `/positions` per Trader every 10 s costs N/10 rps (100 rps at 1,000 Traders). A Trader's Positions can instead be read from chain (`getProgramAccounts` with `dataSize 204` and an owner `memcmp` at offset 8, or `programSubscribe`), which holds cost basis and realized P&L but not mark value. Polymarket's public market WebSocket matched Jupiter's buy/sell prices on the one market probed and states no connection cap, but its Terms of Use restrict capital-markets firms and data distributors. No Jupiter integrator or referral fee was found, though `integratorFeeUsd` appears on positions (0 on all 13 probed). Full findings: [research/26](../research/26-live-data-under-jupiters-limits.md).
