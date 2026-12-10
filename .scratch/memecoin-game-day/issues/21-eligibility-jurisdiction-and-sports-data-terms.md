# Eligibility, jurisdiction and sports data terms

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

What do the sources say about the request's "live sports data, licensing, user eligibility, and jurisdictional requirements"? Cover the following:

- Jupiter Prediction API terms of service, and any rule on showing its prices, positions and scores in a third-party app.
- Which regions Jupiter, Polymarket and Kalshi block, and whether those blocks pass through to an app built on Jupiter, with Vietnam in particular.
- Licensing for showing live football scores and team names or crests next to betting markets (the sources of `/events/scores`, Polymarket's sports feed, league rights).
- How comparable Solana and crypto prediction frontends handle eligibility: IP geoblock, wallet screening, attestations such as Proof or Civic.
- Whether running our own AMM-traded Stream markets and an LP vault that pays Liquidity providers puts us in a different regulatory category from a pure frontend. Look at CFTC event-contract positions and any enforcement against prediction-market frontends or LP pools.

Not legal advice. Label every finding as sourced, sourced via search, or inferred.

## Resolution

Vietnam is on no venue's block list (Jupiter Terms, Polymarket geoblock, Kalshi via search), but Vietnamese law bans online betting and no source exempts prediction markets, so a Vietnam audience is a local-law risk. Jupiter has no Prediction API terms and its Terms are silent on data display. Scores come from licensed feeds (Genius, Sportradar deals), so use plain team names with no crests. Our AMM plus LP vault matches the facts of the CFTC's 2022 Polymarket order, so Streams need their own legal gate, separate from the Game. Details and the unverified list: [research/21](../research/21-eligibility-jurisdiction-and-sports-data-terms.md).
