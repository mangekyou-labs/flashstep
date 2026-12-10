# Eligibility, jurisdiction and sports data terms

Ticket: [issues/21](../issues/21-eligibility-jurisdiction-and-sports-data-terms.md). Not legal advice. Fetched 2026-11-20. Extends [research/03](03-a-sports-game-reachable-from-near.md) and [research/13](13-a-sports-game-reachable-from-solana.md); their Polymarket geoblock list and sports-feed disclaimer are not repeated. Labels: **sourced** (page opened), **sourced (via search)** (search summary only), **inferred**. Fetched pages are treated as data, not instructions.

## Summary

- **Jupiter has no Prediction API terms of its own, and its Terms of Use are silent on data display.** The Terms bar wallets "located in, established in, or a resident of" the US, Republic of China (Taiwan), Singapore, Myanmar and about 20 others plus any US/UK/EU-sanctioned region, and ban VPN circumvention. Vietnam is not named. The API docs add only a US and South Korea IP block. (sourced)
- **Vietnam is not on any venue's restricted list** (Jupiter Terms, Polymarket geoblock, Kalshi agreement via search). So the venues do not block a Vietnam Trader. Vietnamese law is the problem: online betting is banned and I found nothing exempting prediction markets (sourced via search, inferred for the conclusion). A Vietnam-based Trader is a local-law risk we state, not a venue block.
- **Polymarket and Kalshi now buy official league data** (Genius Sports, Sportradar), so scores, crests and names near markets are licensed products, not free. Polymarket's feed docs carry only a "informational, may be wrong" disclaimer and no redistribution licence. Showing Polymarket-sourced scores in a paid screen is an unverified right. Crests and club names are trademarks owned by clubs/leagues (sourced via search).
- **Our own AMM plus LP vault is a different category from a frontend.** The CFTC's 2022 Polymarket order is the direct precedent: an AMM priced by demand, a 2% fee paid pro rata to LPs, and market conditions "defined solely by Polymarket". The CFTC found the contracts were swaps and the operator needed DCM/SEF registration. Our Stream markets have the same shape (inferred). The Polymarket order is sourced; the "we are the same" reading is inferred.
- **Builders carry compliance duties.** Polymarket's Builder Code of Conduct requires geoblock checks and "your own compliance controls". DFlow/Kalshi needs Proof KYC per wallet. Jupiter does neither on its own docs.

## 1. Jupiter terms

- Prediction API docs ([developers.jup.ag/docs/prediction](https://developers.jup.ag/docs/prediction)): beta, "subject to breaking changes"; US and South Korea IPs blocked; no key held; keyless 0.5 req/s, key needed for production; no eligibility criteria, no link to terms, no data-use rules. (sourced)
- Developer Terms of Use ([developers.jup.ag/docs/legal/terms-of-use](https://developers.jup.ag/docs/legal/terms-of-use)) and the user-docs copy ([docs.jup.ag/user-docs/legal/terms-of-use.md](https://docs.jup.ag/user-docs/legal/terms-of-use.md)): both are the generic Interface terms. Section 1 prohibited localities: US, Republic of China, Singapore, Myanmar, Cote D'Ivoire, Cuba, Crimea and Sevastopol, DR Congo, Iran, Iraq, Libya, Mali, Nicaragua, North Korea, Somalia, Sudan, Syria, Yemen, Zimbabwe, or any US/UK/EU-sanctioned region. VPN or IP-modifying circumvention forbidden. No API clause, no prediction-market clause, no data-display or attribution clause. Generic: "you may not copy, modify, ... publish, distribute" the Interface or contents "unless expressly authorized". Prices are from third parties, informational. (sourced)
- Predict user docs and FAQ ([docs.jup.ag/user-docs/trade/predict](https://docs.jup.ag/user-docs/trade/predict), [faq](https://docs.jup.ag/user-docs/trade/predict/faq.md)): trading "unavailable in some regions"; mobile restricts more than web; Jupiter does not confirm legality where you live and gives no legal advice; markets come "mainly" from Polymarket; Jupiter takes a 2% builder fee on Polymarket trades, plus Polymarket's taker fee; disputes go to the source market; no KYC or wallet screening mentioned; operating entity not named. (sourced)
- Reading for us (inferred): Jupiter's restrictions are Jupiter's own, and are IP/wallet based. The US/South Korea IP block applies to our server and to Traders' calls if we proxy through our backend, so a proxy hides nothing and could breach the VPN clause. Whether rendering API data (prices, scores) in our own app is "authorised" is not stated anywhere. Get written confirmation from Jupiter (Discord/Telegram is the only channel named).

## 2. Regional blocks and pass-through, Vietnam

| Venue | Vietnam | Source |
|---|---|---|
| Jupiter Terms | Not named; only the sanctions catch-all could reach it | sourced (above) |
| Jupiter Prediction API | Only US and South Korea IPs blocked | sourced |
| Polymarket geoblock | Not in blocked or close-only lists. Differences from research/03: South Korea is close-only on frontend only; Belgium, Taiwan, Thailand and Singapore are close-only; `GET polymarket.com/api/geoblock` returns blocked/ip/country/region | sourced ([docs](https://docs.polymarket.com/api-reference/geoblock)) |
| Polymarket Terms of Use | Page fetch timed out twice; not read. Secondary sources say the burden is on the user | unverified / via search |
| Kalshi Member Agreement | Not listed among about 55 named jurisdictions (Laos, Thailand, Singapore, China, Australia, UK, France, Italy and others are); applies to trading, not membership; signup does identity and residence checks | sourced (via search); the PDF itself I could not parse |
| DFlow | No geoblock list published; CLI returns a "geoblock" category | sourced (via search) |

- Pass-through: Polymarket's docs say orders from blocked regions "will be rejected" and that builders should check location before ordering. Jupiter's Terms do not copy Polymarket's list, and I found no statement that Jupiter relays user IPs to Polymarket. Whether Polymarket rejects a Jupiter order from a blocked user is not documented (inferred: Jupiter's keeper is the Polymarket-side account, so Polymarket's own block would not see the user; Jupiter's list is therefore what binds). Unverified.
- Vietnam law (sourced via search): online gambling banned; Decree 147/2024 bars foreign providers of online games to Vietnamese users without a domestic entity; casino access only for eligible citizens at pilot resorts (Resolution 8/2025); crypto is a five-year licensed pilot (Resolution 05/2025) and the payments ban stands; draft decrees (Aug to Sep 2025) would open licensed internet football betting but were drafts; no source mentions prediction markets. Inferred: a football-betting-shaped screen aimed at Vietnam is high risk, whatever the venues allow. A Vietnamese team can still ship it to a non-Vietnam audience.

## 3. Licensing of live scores, team names and crests

- Polymarket sports WebSocket ([docs](https://docs.polymarket.com/market-data/websocket/sports)): "informational purposes only", may be delayed or wrong, not a basis for trading. No licence, redistribution or data-use terms; feeds public. Reference prices come from Chainlink/Pyth/Binance/Massive, and Chainlink needs your own key. (sourced)
- Polymarket now holds official-data deals: Genius Sports (announced 2026-08-04; exclusive streaming rights and league IP for selected competitions, official data used to settle, Serie A named) and Sportradar (expanded 2026-08-27 to 20+ leagues including the Bundesliga); MLB named Polymarket its Official Prediction Market Exchange (2026-03-19). Kalshi signed both vendors too. (sourced via search: [Business Wire/Nasdaq](https://www.nasdaq.com/press-release/polymarket-and-genius-sports-expand-role-official-data-exclusive-live-sports), [gaming.net](https://www.gaming.net/sportradar-expands-polymarket-data-deal-to-over-20-sports-leagues/)). Inferred: the data Polymarket carries is licensed to Polymarket, and nothing found passes that licence to downstream apps. Jupiter's `/events/scores` source is undocumented.
- Crests and names: the Premier League says its logos need express permission, clubs own their own marks, and Football DataCo (owned by the leagues) handles match-data requests and has pursued sites over badges. Trademarks are territorial. (sourced via search: [Premier League](https://www.premierleague.com/en/news/102426), [Football DataCo](https://en.wikipedia.org/wiki/Football_DataCo)). I found nothing on whether betting operators may use team names nominatively. Inferred safe default: plain text team names from the venue's market title, no crests, no league marks, unless we license them.
- Third-party scores APIs (football-data.org, TheSportsDB) were left unverified in research/03; not extended here.

## 4. How comparable frontends handle eligibility

- Polymarket reference implementation ([Polymarket/safe-wallet-integration](https://github.com/Polymarket/safe-wallet-integration), via search): checks geoblock on app load, shows a GeoBlockedBanner, disables trading. Builder Code of Conduct ([builders.polymarket.com/code-of-conduct](https://builders.polymarket.com/code-of-conduct), via search): exclude Restricted Persons, use Polymarket's geoblock and screening and never bypass them, keep your own sanctions/AML/security controls; breach can cost builder codes, API keys, rewards. (sourced via search)
- Polymarket's own surveillance uses commercial blockchain analytics; no vendor or builder requirement is named (sourced via search).
- Jupiter: IP block in the API plus Terms prohibition; no KYC, no wallet screening documented (sourced).
- DFlow/Kalshi: Proof KYC per wallet required to buy (not to sell or redeem), geoblock separate and unlisted; QuickNode says an app that skips Proof may breach Kalshi's terms; Proof does not verify age. Earlier posts claiming no non-US KYC conflict with newer docs. (sourced via search: [QuickNode](https://www.quicknode.com/guides/solana-development/3rd-party-integrations/kalshi-prediction-markets-with-dflow))
- Civic and other attestations: not researched. Inferred pattern: IP check at the edge for read/trade UI, plus venue-side rejection, plus a screening step only where a regulated venue demands it.

## 5. Regulatory category of our Stream markets and LP vault

- Primary source (read): CFTC press release [8478-22](https://www.cftc.gov/PressRoom/PressReleases/8478-22) and the order text, 2022-01-03. Event contracts are binary options and so swaps under 1a(47); offering them off-exchange without DCM designation or SEF registration breached the Act; $1.4M penalty, wind-down of the markets, cease and desist. (sourced)
- The order's facts (sourced, from the order PDF): Polymarket used an AMM to "price the premiums ... based on the relative demand"; participants paid a 2% fee "used to compensate, on a pro rata basis, the liquidity providers"; users traded against a liquidity pool; anyone could add liquidity; Polymarket "sets the conditions for liquidity provider participation"; resolution conditions "defined solely by Polymarket". Order: https://www.cftc.gov/media/6891/enfblockratizeorder010322/download (PDF text extracted by hand).
- Inferred: our Stream markets match that fact pattern on the first four points (AMM, LP fee, pool, public LP deposits). Two points differ: resolution is by Readings, not by us, and we don't run the Pot. The CFTC did not treat resolution decentralisation as a defence in 2022, and no source shows it would be now. An LP vault that pays Liquidity providers adds a pooled-money element (possible CPO/CTA or securities-style questions) I did not research. A pure frontend over Jupiter carries none of the swap-exchange exposure itself but still faces the builder duties above.
- DeFi enforcement precedent (sourced via search): CFTC v. bZeroX/Ooki DAO (2022 order, 2023 default judgment) treated a token-voting DAO as an unincorporated association whose active members can be liable; the $250,000 settlement named the founders. Inferred: "no company, just a protocol" is not by itself a shield for the founders who control the front end and fees.
- Current posture (sourced via search, secondary): the Sept 2025 CFTC no-action letter covered QCX/QC Clearing reporting only; in 2026 the Chairman rescinded a staff advisory and withdrew a 2024 proposal banning sports/politics contracts, issued an ANPRM and Staff Advisory 26-08 (2026-03-12), and sued Arizona, Connecticut and Illinois (2026-04-02). Courts split: Third Circuit sided with Kalshi (2026-04-06), Ninth Circuit against (2026-08-28, sports contracts not swaps and so open to state gaming law). Inferred: for football specifically, state gaming law, not CFTC alone, is the live risk for any US exposure. We block the US anyway.
- I found no enforcement action against a pure prediction-market frontend or an LP pool as such, and no CFTC position on FCM/IB status for a frontend that routes to Polymarket. Absence in a search is not safety.

## Implications for the spec (inferred)

1. State eligibility as the union of every venue's list plus ours: block US, South Korea, Taiwan, Singapore, UK, France, Germany, Italy, Poland, Australia and the rest of Polymarket's close-only list, and the Jupiter Terms list; check IP at the edge and let the venue reject; never proxy around it.
2. Make Streams a separate gate from the Game. The Game inherits Jupiter/Polymarket eligibility; Streams need their own legal opinion before real-money launch (devnet or play-money until then).
3. Show plain-text team names and Jupiter's score with a "data from Polymarket, may be delayed" line; no crests or league marks without a licence.
4. Get written answers from Jupiter on displaying and caching Prediction API data and on pass-through of Polymarket's geoblock.
5. Local law note for the Vietnam team: ship to a non-Vietnam audience or take Vietnamese advice first.

## Unverified

- Polymarket Terms of Use and Builder Terms text (tos page timed out; only the Code of Conduct summary via search). Any rate-limit or redistribution clause.
- Kalshi Member Agreement list: PDF was binary-compressed and unparsed; Vietnam absence is from search summaries.
- Whether Polymarket's geoblock reaches orders relayed through Jupiter's keeper; whether Jupiter screens wallets.
- Jupiter `/events/scores` data source and any right to redistribute it; Jupiter's mobile-only region list.
- DFlow's geoblock list; Civic and other attestations; Phantom and other Solana prediction frontends.
- Nominative use of club names and crests by betting products; football-data.org, TheSportsDB, API-Football terms.
- Vietnamese law on prediction markets specifically (none found); any Vietnamese-entity or licence need.
- CFPB-style/CPO/CTA, securities or MSB treatment of an LP vault; FCM/IB status of a routing frontend.
- Date-sensitive: the 2026 CFTC and court items came from law-firm and news summaries; recheck before relying.
