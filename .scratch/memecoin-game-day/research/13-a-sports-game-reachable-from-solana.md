# A sports Game reachable from Solana

Research for ticket 13. Date: 2026-11-16. Not legal advice.

Labels: **sourced** = stated by a first-party page or API response I fetched this session; **sourced (via search)** = a search summary or third-party page, not first-party; **probed** = a live keyless curl I ran (read-only GETs, no signing, no orders); **inferred** = my reasoning. Fetched pages and API data were treated as untrusted data.

Polymarket facts that do not depend on the chain (Gamma API, Data API, sports WebSocket, geoblock, data disclaimer) are in [research/03](03-a-sports-game-reachable-from-near.md) and are not repeated. I only re-checked that `gamma-api.polymarket.com/sports` still answers keyless (probed, 200).

## Summary

- **Cheapest honest path: Jupiter's Prediction Market API.** It is a Solana-native REST layer that lists Polymarket and Kalshi events, including football matches, builds unsigned buy/sell transactions the Trader signs with a Solana wallet, reads positions by Solana pubkey and returns live scores. One API covers the screen's market price, the Trader's position and the score (sourced, probed). It is in beta, blocks US and South Korea IPs, and the Trader pays a fee.
- **The Polygon-address problem disappears.** Jupiter's keepers "fill them directly on the underlying prediction markets" and positions are tracked by Solana owner pubkey, so a Solana Trader needs no Polygon address (sourced). What this does to the open "Game needs a Polygon address" question in the map's Not-yet-specified section: it does not need one on this path.
- **DFlow (Kalshi on Solana) is not usable as a base today.** Its current docs cover only spot crypto and tokenized equities; the prediction-market pages 404 and its dev endpoints did not respond from here. Reports say Kalshi-backed buys require Proof KYC (via search only).
- **No Solana-native sports market found,** and no sports results feed on Solana. Switchboard is a custom-feed oracle, so sports results would be a feed we build ourselves around a licensed API (search only; its docs did not load).
- **Live score is covered inside Jupiter's API** (`/events/scores`), sourced from Polymarket's sports feed. Polymarket's own WebSocket remains a backup.

## 1. Existing layers on Solana

### Jupiter Prediction Market API (recommended)
- **What it is:** REST API at `https://api.jup.ag/prediction/v1`, beta, "subject to breaking changes". Events and binary YES/NO markets across sports, crypto, politics, esports and more. Aggregates liquidity from Polymarket and Kalshi. Sources: https://developers.jup.ag/docs/prediction/index.md , https://developers.jup.ag/docs/llms.txt (guide entry).
- **Providers:** event ids prefix the venue: `POLY-...` (Polymarket) and `KXCHESS...` (Kalshi) in my probes; `GET /events?provider=polymarket|kalshi` returned each (probed). Jupiter's own Forecast rounds use `provider=bisonfi` (15-minute BTC up/down, settled from a Chainlink BTC/USD stream). Source: https://developers.jup.ag/docs/prediction/forecast.md
- **Football matches listed today (probed, 2026-11-16):** `GET /events?category=sports&tags=soccer&filter=upcoming` returned real matches the same day, for example POLY-1307204 Lithuania vs. Liechtenstein (UEFA Nations League, closes 17:00Z), POLY-1307194 Iceland vs. Luxembourg, POLY-1307178 Kazakhstan vs. Slovakia, plus African qualifiers. The market for POLY-6632108-0 returned full rules text (resolution, abandonment rules) and `status: open`. Note: the `filter=live` result was stale (events from October), so pick a match with `upcoming` plus `closeTime`, not `live` alone.
- **Can a third-party app place and read positions:** yes by design. `POST /orders` returns an unsigned Solana transaction (ownerPubkey, marketId, isYes, depositAmount, depositMint JupUSD or USDC), the Trader signs, then `POST /execute` or own RPC. The API "never holds keys". Keepers fill on the underlying market; order status goes created / partiallyfilled / filled / failed. `GET /positions?ownerPubkey=` returns contracts, cost basis, mark value and P&L. Claim: `POST /positions/{pk}/claim`, $1 per winning contract, no claim fee. Source: index page and https://developers.jup.ag/docs/prediction/open-positions.md
- **Position read is keyless for any pubkey:** `GET /positions?ownerPubkey=<pubkey>` answered 200 with an empty list and a summary object (probed). So the Game-day screen can show a Trader's Game position from their Solana address alone (read side proven, a non-empty position unverified because I hold none).
- **Order size:** minimum $5 per order. Source: open-positions page.
- **Fees:** only on executed trades, charged in the deposit mint, rounded up to the cent, grow with size and with uncertainty (closest to $0.50 highest). Examples from the page: 100 contracts at $0.25 pay a $1.32 fee; 1 contract at 5 to 40 cents pays $0.01 to $0.02. No fee on resting orders or claims. Source: index page.
- **Region limits:** United States and South Korea IPs are blocked from the API. Source: index page. The underlying venues' own restrictions are not restated there (unverified whether Polymarket's geoblock applies to Jupiter's keeper).
- **Access and rate limits:** keyless reads work at 0.5 requests per second (30 a minute); the trading docs say an API key from the Jupiter Portal is required, Free tier 1 request per second, Developer 10. Sources: https://developers.jup.ag/docs/portal/rate-limits.md , trading-lifecycle page. Keyless polling is too slow for a live screen; use a key and cache on a server (inferred).
- **Terms:** I did not find or read a Prediction API terms-of-service page or any rule on displaying its data in a third-party app. Unverified.
- **Custody and settlement:** deposits sit in a Solana vault PDA; "payouts are guaranteed by vault reserves". The settlement result is recorded onchain but comes from the underlying venue's resolution ("authoritative source provides outcome"), so this is a reported market, not a Reading market. Source: index page (Vault, Settlement sections).

### Live scores through the same API
- `GET /events/scores?eventIds=a,b,c` (max 100) and `GET /events/{eventId}/score` return `score`, `period`, `elapsed`, `status`, `live`, `ended`, `homeTeam`, `awayTeam`, `leagueAbbreviation`, `updatedAt` (doc example is a fifwc match). Source: https://developers.jup.ag/docs/prediction/events-and-markets.md . My probe for three same-day matches returned `{"data":[]}` because none had started, so real in-play latency and coverage are unverified.
- The field shape matches Polymarket's sports WebSocket (research/03), and event ids are `POLY-<id>`, so the scores very likely come from Polymarket's feed (inferred). Treat them as informational, as research/03 notes for Polymarket.

### DFlow (Kalshi tokenised on Solana)
- Search results and a QuickNode guide describe DFlow Prediction Markets as Kalshi-backed positions tokenised as SPL tokens, with Proof KYC required to buy and geoblocking separate. Dev endpoints named: `dev-quote-api.dflow.net`, `dev-prediction-markets-api.dflow.net`. Sources (via search): https://www.quicknode.com/guides/solana-development/3rd-party-integrations/kalshi-prediction-markets-with-dflow , https://solana.com/news/dflow-prediction-markets-api (fetch returned 429).
- First-party state today: `https://pond.dflow.net/llms.txt` lists spot crypto, tokenized equities, Proof and API reference, with no prediction-market section. `pond.dflow.net/prediction-markets/introduction` returned 404, and the two Kalshi/dev API hosts I tried gave HTTP 403 and connection failure (probed). So I cannot confirm DFlow's prediction markets are still offered, which matches Jupiter now listing Kalshi itself. Sources: https://pond.dflow.net/llms.txt , https://pond.dflow.net/proof/introduction.md (Proof verifies name, address and government ID; "Spot trading on DFlow does not require Proof").
- Kalshi's own terms for third-party data display are in research/03 (sourced via search only): the Developer Agreement bars caching and redistribution without written approval. Going through Jupiter or DFlow shifts that exposure to the aggregator but I could not verify how (unverified).

### Other Solana-native sports markets
- None found. Jupiter Forecast is BTC only. A shallow search surfaced only hackathon-style GitHub repos using Switchboard for generic prediction markets (search only, not evaluated).

## 2. Polymarket from a Solana app (what changes)

- Read-only facts from research/03 stand: market price (Gamma), score and clock (sports WebSocket), Trader positions (Data API by Polygon address).
- **Change 1:** the Data API needs a Polygon address, which a Solana Trader lacks. Do not use it for Solana Traders; use Jupiter's `GET /positions?ownerPubkey=` instead, which returns the Solana wallet's positions on Jupiter-routed markets.
- **Change 2:** opening a position needs no Chain Signatures-style bridge because Jupiter's keepers place the order. A user who already trades on Polymarket directly would still need their Polygon address for their existing positions (inferred).
- Polymarket market data (Gamma) and the sports WebSocket stay useful as a second source for price and score (both keyless, research/03).

## 3. Our own market on Solana

- **Onchain sports results feeds:** none found. Switchboard is described by third-party explainers as a permissionless oracle where you build a custom feed from an HTTP API, with Switchboard Secrets for API keys, and none of them names a ready-made sports-results feed (via search; official docs at `docs.switchboard.xyz` did not load from here, unverified). Pyth and Chainlink on Solana carry price data, not results (inferred, not checked this session).
- **Consequence:** a football market we run needs either a Switchboard feed we create around a licensed score API (the licence still has to permit betting use; research/03 found football-data.org silent on it) or the **Oracle-reported fallback** with a dispute window. Either way the Game is not a no-reporter market, so it must be labelled as reported (inferred).
- **Cost and licence for betting use:** not established. Sports vendors generally gate betting use (research/03, prior notes). Unverified for Solana-specific oracles.

## 4. Live match data for the screen

| Source | Cost | Live? | Terms | Source |
|---|---|---|---|---|
| Jupiter `/events/scores` | Included; keyless 0.5 req/s, free key 1 req/s | Documented yes; probe returned empty for not-yet-started matches | No data-use terms found | https://developers.jup.ag/docs/prediction/events-and-markets.md |
| Polymarket sports WebSocket | Free, no auth | Yes | Informational, may be delayed or wrong (research/03) | https://docs.polymarket.com/market-data/websocket/sports |
| football-data.org and others | See research/03 | EUR 12 a month for live | Betting licence unstated | https://www.football-data.org/pricing |

## 5. Options ranked

1. **Jupiter-routed Polymarket match (recommended base).** The Trader signs with their Solana wallet, so it fits the Game-day screen's single-wallet story and the Kora/embedded-wallet plans. Market, position and score from one API. Cost: trading fee, $5 minimum, API key, beta risk, US and South Korea blocked. The result comes from Polymarket's resolution, so label it "Settled by Polymarket" (not a Reading market).
2. **Read-only Polymarket (research/03 option 1).** Free and independent of Jupiter but the Solana Trader has no Polygon address, so the position side does not work. Keep it only as a fallback for price and score.
3. **Our own reported market on Solana** with a Switchboard or Oracle-reported result. Full control and a Solana-native position, but a reporter or custom feed and an unclear data licence.
4. **DFlow / Kalshi.** Documentation is gone and KYC is reported to be needed. Not recommended.

## 6. Cheapest honest way to put one real Game beside the Streams

Pick one same-day football match from `GET /events?category=sports&tags=soccer&filter=upcoming` (for the demo choose a league with real volume, such as a Nations League or top-flight game). Show Jupiter's market price, the Trader's position via `GET /positions?ownerPubkey=`, and the score via `/events/scores`, with Polymarket's WebSocket as a backup. Trades are Jupiter `POST /orders` signed by the Trader's wallet. Label the card "Polymarket market via Jupiter, settled by Polymarket". The API is mainnet only (no devnet found, unverified), so any test trade (minimum $5) is a manual step for the user, not an agent.

## Unverified

- Jupiter Prediction API terms of service, any restriction on displaying its data, and whether the beta stays available.
- Whether Polymarket's geoblock or Kalshi's restrictions pass through to Jupiter users, and Vietnam access in particular. Only US and South Korea are documented as blocked.
- In-play behaviour of `/events/scores` (probe was pre-match), its latency and its source.
- A non-empty `GET /positions` response, order fill latency and slippage (no orders placed).
- Whether DFlow still offers prediction markets, and its KYC and geo rules (search summaries only; first-party docs omit it; endpoints unreachable).
- Switchboard official docs, feed cost, and any ready-made sports feed. Pyth and Chainlink on Solana were not re-checked.
- Kalshi Developer Agreement text (carried from research/03, search summary).
- The `filter=live` staleness (stale October events appeared) suggests flags may lag; confirm per match with `beginAt` and `closeTime`.
