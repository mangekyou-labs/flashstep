# A sports Game reachable from NEAR

Research for ticket 03. Date: 2026-11-14. Not legal advice.

Labels: **sourced** = stated by a first-party page I fetched this session; **sourced (via search)** = a search summary of a first-party document I could not open myself; **inferred** = my reasoning.

## Summary

- **Cheapest honest path: show a real Polymarket football match read-only, with its live score from Polymarket's own public sports WebSocket, and let the Trader hold the position through a Polymarket-linked flow or a clearly labelled fallback.** Read-only needs no key, no wallet and no cost (sourced).
- **Polymarket positions can be read into a NEAR app for any wallet, with no auth.** `GET https://data-api.polymarket.com/v2/positions?user=<address>` returns size, average price, current price, PnL and redeemable flags (sourced).
- **Opening a Polymarket position from NEAR is technically reachable but unproven.** NEAR Chain Signatures can sign for Polygon via `v1.signer` (sourced), and Polymarket orders are signed by an EVM wallet (sourced for the wallet-signer requirement; EIP-712 detail is secondary). No one has shipped it that I found. It needs Polygon USDC funded, probably through NEAR Intents, whose supported-asset list I could not read. Treat it as a stretch build, not the base plan (inferred).
- **Kalshi is read-only at best and legally awkward.** Public market data is keyless (sourced), but the Developer Agreement reportedly bars caching, aggregating or sharing API data and facilitating trades for other members (sourced via search). A public Game-day screen is a redistribution case needing written approval (inferred).
- **No onchain sports results feed exists on NEAR.** NEAR's oracle directory lists only Pyth (prices) and OutLayer's price oracle (sourced). Running our own football market needs the Oracle-reported fallback, with a human or script reporting the final score from a licensed or permitted feed.
- **Live score data is cheap only where the licence is silent or permissive.** football-data.org has a free tier with delayed scores and EUR 12 a month for live scores, but its page does not say whether commercial or betting use is allowed (sourced). Polymarket's own sports feed is free but informational only.

## 1. Existing layers

### Polymarket (read)
- **Market discovery:** Gamma API at `https://gamma-api.polymarket.com`, "public and does not require authentication". `GET /sports` lists sports with tags (examples `epl`, `lal`); `GET /events/keyset?tag_id=<id>&closed=false` lists events; companion markets for one game share a `gameId` (`-more-markets`, `-halftime-result`, `-exact-score`). Sources: https://docs.polymarket.com/market-data/discover-markets
- **Positions by wallet:** `GET https://data-api.polymarket.com/v2/positions?user=<address>`, no auth headers in the documented example, cursor pagination, `status=CLOSED` for closed positions. Fields: `condition_id`, `token_id`, `current_size`, `avg_price`, `entry_cost_usdc`, `current_price`, `current_value`, `unrealized_pnl`, `total_pnl`, `redeemable`, `title`, `event_slug`, `outcome`. Source: https://docs.polymarket.com/trading/wallet-activity
- **Catch:** this reads positions for a Polygon address. A NEAR Trader has one only if they link a Polygon wallet or we derive one with Chain Signatures (inferred).
- **Rate limits and data terms:** not found on pages I read. The Polymarket Terms of Service fetch failed (connection reset). Unverified.

### Polymarket (trade)
- Trading needs a funded account (the quick start recommends 10 pUSD), a wallet address and a signer private key; Session Keys let a separate signer place and cancel orders without the owner key. Source: https://docs.polymarket.com/developers/CLOB/introduction
- **Geoblock:** orders from blocked regions are rejected on the API. Fully blocked: Iran, Syria, Cuba, North Korea, Crimea, Donetsk, Luhansk. Close-only on frontend and API (no new positions) includes the United States, United Kingdom, Singapore, Thailand, Germany, France, Italy, Poland, Australia, Brazil and others. Vietnam is not in the list I fetched. Read-only data is not addressed ("contact support"). Source: https://docs.polymarket.com/api-reference/geoblock
- **NEAR route (inferred, unproven):** Chain Signatures: a NEAR account plus a derivation path (the doc example is `polygon-1`) gives an EVM address; the app calls `sign` on `v1.signer` with `domain_id` 0 (secp256k1), then broadcasts the signed transaction itself. Polygon is on the supported list. The doc gives no cost or latency, and says to use a distinct path per chain. Source: https://docs.near.org/chain-abstraction/chain-signatures . A search found one third-party concept post (NearMarket, Medium, about 13 months old) and no shipped NEAR-to-Polymarket integration (secondary).
- **NEAR Intents:** the docs I fetched describe a 1-Click Swap API for cross-chain swaps and a `/v0/tokens` list; the page does not name Polygon USDC or Polymarket. Whether a NEAR user can fund Polygon USDC through it is unverified. Source: https://docs.near-intents.org/

### Kalshi
- **Read:** REST market data under `https://external-api.kalshi.com/trade-api/v2` needs no keys; REST data is briefly cached and the guide recommends WebSockets for live prices, which need authentication; trading and portfolio endpoints need authentication. Source: https://docs.kalshi.com/getting_started/quick_start_market_data
- **Positions:** a Trader's Kalshi positions need that Trader's own API credentials, so no wallet-style public lookup (inferred from "portfolio endpoints need authentication").
- **Terms (sourced via search, not opened by me):** Developer Agreement v1.1 limits API use to the member's own trading, bars collecting, caching, aggregating or storing API data and sharing it with third parties without written authorization, and bars facilitating trades for others. Separate Data Terms: personal, non-commercial use only. Documents: https://assets.kalshi.com/Kalshi-Developer-Agreement.pdf and https://kalshi-public-docs.s3.amazonaws.com/kalshi-data-terms-of-service.pdf . My fetch of the agreement page was rate-limited, so recheck before relying on this.
- **Verdict:** not a safe base for a public screen without Kalshi's written approval (inferred). Kalshi is also a regulated US venue, so a Vietnam-based Trader is probably not its audience (inferred).

### NEAR-native sports markets
- I found none. The only NEAR prediction-market item was the NearMarket concept post (secondary). The search was shallow; Unverified.

## 2. Our own market on NEAR

- **Onchain results feeds:** NEAR's oracle directory lists Pyth (`pyth-oracle.near`, price feeds) and OutLayer's TEE price oracle (`price-oracle.near`); neither provides sports results. The page says sports results are only an example of event data, and notes OutLayer also offers VRF, AI calls and cross-chain reads. Source: https://docs.near.org/primitives/oracles
- **Off-NEAR options:** Chainlink sports work is on EVM chains; one hackathon project (goal.live) fetches final results from Goalserve via Chainlink CRE on Sepolia, and SportsDataIO has a Chainlink partnership (secondary, search summary; none mention NEAR). Reaching them from NEAR would add a cross-chain hop (inferred).
- **Consequence:** a football market we run on NEAR needs the **Oracle-reported fallback**: an Oracle account posts the final score from a named source, with a dispute window. This breaks the "nobody reports" property that the map keeps for Stream markets, so the Game must be labelled as reported (inferred from the map's Notes).
- **Licence for betting use:** per the prior note (`../../paid-fast-rounds/research/26-event-domains-for-30-second-rounds.md`), sports vendors generally bar or gate betting use (Sportradar "No Gambling" clause via search; PandaScore and Riot for esports). I did not re-verify those. For the final score only, a cheap feed still has to permit commercial betting use; football-data.org's pricing page does not say (sourced) and points to an email contact.

## 3. Live match data for the screen

| Source | Cost | Live? | Terms | Source page |
|---|---|---|---|---|
| Polymarket sports WebSocket `wss://sports-api.polymarket.com/ws` | Free, no auth documented, no subscribe frame | Yes: `score` ("home-away"), `period`, `elapsed`, `status`, `live`, `ended`, `gameId`; soccer included | Doc warns data is informational, may be delayed or wrong, not sole basis for trading; redistribution terms not found | https://docs.polymarket.com/market-data/websocket/sports |
| football-data.org | Free: 12 competitions, 10 calls/min, scores delayed. EUR 12/month adds livescores (20 calls/min); EUR 49 for 30 competitions | Delayed on free | Pricing page silent on commercial use; asks to email the owner. Terms page URL I tried returned 404 | https://www.football-data.org/pricing |
| TheSportsDB | Free 30 req/min; livescores in V2 API, premium only; price not on the page | Premium only | Terms page not read | https://www.thesportsdb.com/documentation |
| API-Football | Pricing page returned 403 | Unverified | Unverified | https://www.api-football.com/pricing |

- Polymarket's feed is in Polymarket's own context: it is the same game the Trader's Polymarket position is on, so the score and the position cannot disagree about which match (inferred).
- Free feeds without a live tier would mean polling and a delayed clock; fine for a pitch, honest only if the screen shows "delayed" (inferred).

## 4. Options ranked

1. **Read-only Polymarket Game (recommended base).** The screen shows one football match: Polymarket market price (Gamma), the Trader's linked Polygon wallet position (Data API) and live score (sports WebSocket). Cost $0, no custody, no Kalshi-type licence gate. Weakness: the position is not opened on NEAR, and read terms are unverified.
2. **Add open-from-NEAR through Chain Signatures** (stretch). Derive a Polygon address from the Trader's NEAR account, fund it, sign Polymarket orders. Unproven, unknown cost and latency, funding path unverified, and geoblock applies to the derived address's real user. Do after option 1 works.
3. **Our own reported market on NEAR.** Full control and a NEAR-native position, with a score feed (football-data.org EUR 12 live tier, licence to confirm) and an Oracle report. Honest only if the screen labels it "Reported", because it breaks the no-reporter property.
4. **Kalshi.** Only with written approval for display; not recommended.

## 5. Cheapest honest way to put one real Game beside the Streams

Pick one upcoming football match that Polymarket lists (find it via `GET /sports` and the league tag), show its market and the Trader's position read from the Data API, and use Polymarket's sports WebSocket for score and clock. Label the card "Polymarket market, read-only" plus the data-disclaimer. If the Trader must hold a position inside NEAR, fall back to option 3 and label it "Reported by Oracle".

## Unverified

- Polymarket Terms of Service and any data redistribution, rate-limit or builder-terms limits for a third-party display (ToS fetch failed; no rate limit page found).
- Whether Polymarket read endpoints are available to Vietnam-based users; geoblock docs cover orders only.
- Whether NEAR Intents can bridge to Polygon USDC; Chain Signatures cost and latency for signing Polymarket orders; EIP-712 order signing from `v1.signer` (not on the page I read).
- Kalshi Developer Agreement text (search summary only), and Kalshi WebSocket auth details.
- football-data.org commercial or betting licence; its terms page returned 404.
- TheSportsDB premium price and terms; API-Football (403).
- Whether Polymarket lists a suitable football match on the day of the demo, and the sports WebSocket's real latency.
- Any NEAR-native sports market or sports oracle beyond the NEAR oracle directory (shallow search).
