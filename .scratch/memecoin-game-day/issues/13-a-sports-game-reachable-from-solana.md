# A sports Game reachable from Solana

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

How can a Trader on Solana hold a position on one real football match and see it live on the Game-day screen?

Cover:
- **Existing layers on Solana**: Kalshi sports markets tradable on Solana (DFlow, Jupiter or others): which matches are listed, whether a third-party app can place and read positions, fees, terms and region limits. Any other Solana-native sports market.
- **Polymarket from a Solana app**: [A sports Game reachable from NEAR](03-a-sports-game-reachable-from-near.md) found a read-only path (Gamma API, Data API by Polygon address, sports WebSocket). What changes for a Solana Trader, who has no Polygon address?
- **Our own market**: onchain sports results feeds on Solana (Switchboard, others), their cost and licence for betting use. Otherwise, the Oracle-reported fallback.
- **Live match data for the screen**: score and clock feeds a frontend can show, their cost and terms.

End with the cheapest honest way to have one real Game on the screen beside the Streams.

## Solana skills

Call the solana-dev skill (kit/overview.md, rpc-quick-lookups.md) for reading or trading an existing Solana market.

## Resolution

Cheapest honest path: show one real football match from Polymarket through Jupiter's Prediction Market API (`https://api.jup.ag/prediction/v1`). The Trader signs `POST /orders` with a Solana wallet (Jupiter's keepers fill on Polymarket), the position is read keyless by Solana pubkey (`GET /positions?ownerPubkey=`), and price and live score come from `/markets` and `/events/scores`. This removes the Polygon-address problem from the NEAR research. Costs and limits: beta API, $5 minimum order, a fee on executed trades, an API key for trading and for a usable rate limit, and US and South Korea IPs blocked. The result is settled by Polymarket, so label the card "Settled by Polymarket", not a Reading market.

If the Trader must hold a position on our own contracts, run our own market with the Oracle-reported fallback and label it "Reported by Oracle": no sports results feed exists on Solana, and Switchboard would need a custom feed around a licensed score API. DFlow's Kalshi prediction-market docs are gone and its dev endpoints did not respond, so it is not a base. Kalshi direct stays awkward on data terms.

Unverified: Jupiter's terms and data-display limits, Vietnam access and whether Polymarket's geoblock passes through, in-play behaviour of `/events/scores` (probed pre-match only), a non-empty positions response and fill behaviour (no orders placed), DFlow's current availability and KYC, Switchboard docs and sports-feed licensing, Kalshi agreement text.

Details and sources: [research/13-a-sports-game-reachable-from-solana.md](../research/13-a-sports-game-reachable-from-solana.md)
