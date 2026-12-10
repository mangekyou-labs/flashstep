# A sports Game reachable from NEAR

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

How can a Trader on NEAR hold a position on one real football match and see it live on the Game-day screen?

Cover:
- **Existing layers**: can positions on Polymarket, Kalshi or any NEAR-native sports market be opened from, or read into, a NEAR app (public positions API, NEAR Intents, chain signatures)? Read-only display counts.
- **Our own market**: if we run the market ourselves, which onchain sports results feeds exist on or reachable from NEAR (oracles, data providers), their cost, and their licence terms for betting use. Otherwise, the Oracle-reported fallback.
- **Live match data for the screen**: score and clock feeds a frontend can show, their cost and terms.

End with the cheapest honest way to have one real Game on the screen beside the Streams.

## Resolution

Cheapest honest path: show one real football match from Polymarket read-only. Market price comes from the keyless Gamma API, the Trader's position from the keyless Data API (`/v2/positions?user=<polygon address>`), and score and clock from Polymarket's free sports WebSocket (`wss://sports-api.polymarket.com/ws`, informational only). Opening a Polymarket position from NEAR is reachable in principle (Chain Signatures can sign for Polygon) but nobody has shipped it, funding via NEAR Intents is unconfirmed, and Polymarket geoblocks orders from many regions. Kalshi data is keyless to read but its Developer Agreement reportedly bars caching, aggregating and sharing data, so skip it. No NEAR-native sports market exists.

If the Trader must hold a position inside NEAR, run our own market with the Oracle-reported fallback (no sports oracle exists on NEAR; only Pyth and a price oracle) and label it "Reported by Oracle", since it breaks the no-reporter property. A live-score feed such as football-data.org costs EUR 12 a month, but its commercial and betting licence is unstated.

Unverified: Polymarket ToS and read-only terms (fetch failed), Vietnam read access, NEAR Intents funding of Polygon USDC, Chain Signatures cost and latency for Polymarket orders, Kalshi agreement text (search summary only), football-data.org licence.

Details and sources: [research/03-a-sports-game-reachable-from-near.md](../research/03-a-sports-game-reachable-from-near.md)
