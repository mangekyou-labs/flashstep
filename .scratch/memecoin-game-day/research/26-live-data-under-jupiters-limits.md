# Live data under Jupiter's limits

Research for ticket 26. Date: 2026-12-07. Not legal advice.

Labels: **sourced** = stated by a first-party page I fetched this session; **sourced (via search)** = a search summary or third-party page; **probed** = a live keyless read-only call I ran (Jupiter API GETs at under 0.5 rps, Polymarket public GETs and public WebSockets, public Solana RPC reads and a short websocket test; no signing, no orders, no keys); **inferred** = my reasoning. All fetched data was treated as untrusted. API facts already in [research/13](13-a-sports-game-reachable-from-solana.md) and the program facts in [research/19](19-can-a-program-read-jupiters-result-onchain.md) are not repeated. The sample wallet used for the position probes came from Jupiter's public `/trades` feed; its data is also public onchain.

## Summary

- **Jupiter limits are per organisation, by plan: Keyless 0.5 rps, Free 1, Developer 10 ($25/mo), Launch 50 ($100/mo), Pro 150 ($500/mo), Enterprise above that by contact.** Every request costs 1 credit on paid plans, so the monthly credits cap the sustained average (Developer 25M credits is about 9.6 rps). All plans share the same data freshness. No push channel exists for prediction data: no WebSocket, SSE or webhook was found in the docs, the index or the OpenAPI spec (sourced, probed).
- **A shared server cache for 30 Games costs about 1 to 7 rps; the per-Trader calls are what scale.** Prices and scores for 30 Games at a 5 s refresh need roughly 0.8 to 1.0 rps (3 `/events` pages of 10 events plus 1 `/events/scores` call plus `/trading-status`). Polling `/positions` per Trader every 10 s costs N/10 rps: 10 rps at 100 Traders, 100 rps at 1,000. That needs Launch or Pro on Jupiter alone, or no polling at all (next point).
- **Positions can be read from chain with no Jupiter call.** The Position account is 204 bytes, owned by the Jupiter program; a `getProgramAccounts` filter of `dataSize 204` plus `memcmp offset 8 = owner` returned exactly the 13 positions the API listed for a sample wallet, and `programSubscribe` with the same filters and `accountSubscribe` were both accepted by the public mainnet RPC (probed). The account holds contracts, cost basis, fees and realized P&L, not mark value or unrealized P&L; those need a price (probed, IDL).
- **Polymarket's public market WebSocket carries the same prices without Jupiter's limit.** For one market, Polymarket's best bid/ask on the matching clob token (0.57 / 0.58) equalled Jupiter's `sellYesPriceUsd` / `buyYesPriceUsd` (570000 / 580000) (probed, n=1). Jupiter's fee is not in those fields; it appears in the order build's `estimatedTotalFeeUsd`. The WebSocket docs give no connection or subscription cap. Polymarket's Terms of Use bar a "Capital Market Client" or market-data distributor from using its data without written agreement.
- **Solana side:** public RPC returns rate-limit headers (probed: 5 pubsub subscriptions, 40 connections, 40 new connections per window per IP). Helius lists 1,000 subscriptions per WebSocket connection on all plans and 5 / 150 / 250 / 1,000 concurrent connections (Free / Developer / Business / Professional). Yellowstone-style gRPC is Business-plan on mainnet at Helius ($499/mo).
- **Side check: no integrator or referral fee was found.** `integratorFeeUsd` is on every Position response and was `"0"` on all 13 I read, but the create-order request has no field to set one and no docs page mentions it (sourced, probed). Whether a partner programme exists is unverified.

## 1. Jupiter's limits today

**Tiers (sourced: https://developers.jup.ag/docs/portal/rate-limits.md, https://developers.jup.ag/docs/portal/plans.md).**

| Tier | rps | per minute | Price/month | Credits/month |
|---|---|---|---|---|
| Keyless | 0.5 | 30 | none | n/a |
| Free | 1 | 60 | $0 | unlimited |
| Developer | 10 | 600 | $25 | 25M |
| Launch | 50 | 3,000 | $100 | 100M |
| Pro | 150 | 9,000 | $500 | 500M, priority support |
| Enterprise | above 150 | by contact | volume pricing | by contact |

- **Window:** a 60-second sliding window; no extra lockout after a 429 (sourced: rate-limits page).
- **Per key or per IP:** "per organisation, not per API key. Creating multiple keys or teams does not increase it." Firewall rules can add limits per IP, key or team on top (sourced). The page does not say how keyless is scoped; per IP is the likely reading (inferred).
- **Credits:** every endpoint defaults to 1 credit; the Prediction rows (events, markets, orders, positions, orderbook) are 1 each. Free has unlimited credits and is limited only by rate. Usage above the paid allowance is billed (sourced: plans page). Sustained average at full credit use: Developer about 9.6 rps, Launch about 38.6, Pro about 193 (inferred, 30-day month).
- **Probed header oddity:** keyless 200 responses carried `x-ratelimit-remaining: 99` after one call and `x-ratelimit-current: 1`, with a reset time 10 s ahead, which looks like a bucket of about 100 per 10 s, not 30 per 60 s. I stayed under 0.5 rps and did not test it, so the real keyless ceiling is unverified (probed).
- **Other facts:** `x-cache: Miss from cloudfront` on every response and no `cache-control` header seen (probed). The gateway has six regions, the same for all plans (sourced: https://developers.jup.ag/docs/portal/latency.md). The Prediction API is beta and rejects buy orders from US, South Korea and Australia IPs (sourced: https://developers.jup.ag/docs/prediction/index.md).
- **Push channels:** none found. The docs index lists a swap RFQ webhook and gRPC stream for market makers only. The Prediction pages, the OpenAPI spec (27 endpoints, https://developers.jup.ag/docs/openapi-spec/prediction/prediction.yaml) and `/trading-lifecycle` all say to poll (e.g. "poll `GET /orders/status/{orderPubkey}`"). A global `GET /trades` feed of recent fills exists but is a poll too (sourced, probed).

## 2. Request budget

Shapes I measured (probed): `GET /events?category=sports&filter=upcoming&includeMarkets=true` returns **10 events per page**, 124 KB, with each market's `pricing` nested. `GET /positions?ownerPubkey=` returned all 13 positions in one page with a `summary`; its page size is unstated. `/events/scores` takes up to 100 ids (sourced). One poll of `/events/scores` for a not-yet-started game returned `{"data":[]}` (probed, same as research/13).

Assumptions (all mine): refresh every 5 s for prices and scores; 30 Games, one event each; moneyline markets only; one `/trading-status` per refresh; `/positions` per Trader every 10 s while the screen is open; `/orders/status` about 3 polls per trade and one trade per Trader per 10 minutes. `/orderbook` is per market, so only the markets shown in detail (assume 10 of them, every 5 s) are counted.

| Call | Kind | How it scales | 30 Games, 100 Traders | 30 Games, 1,000 Traders |
|---|---|---|---|---|
| `/events?includeMarkets=true` (30 events = 3 pages) | shared | 3 per 5 s | 0.6 rps | 0.6 rps |
| `/events/scores` (30 ids, 1 batch) | shared | 1 per 5 s | 0.2 rps | 0.2 rps |
| `/trading-status` | shared | 1 per 5 s | 0.2 rps | 0.2 rps |
| `/orderbook` (10 markets in detail) | shared | 10 per 5 s | 2.0 rps | 2.0 rps |
| `/markets/{id}` per market instead of `/events` (alternative) | shared | 30 per 5 s | 6.0 rps | 6.0 rps |
| **Shared subtotal (events path)** | | | **about 3.0 rps** | **about 3.0 rps** |
| `/positions?ownerPubkey=` at 10 s | per Trader | N / 10 | 10 rps | 100 rps |
| `/positions` at 30 s | per Trader | N / 30 | 3.3 rps | 33 rps |
| `/orders/status` (3 polls per trade, 1 trade per 10 min) | per Trader | N x 3 / 600 | 0.5 rps | 5 rps |
| **Total with `/positions` at 10 s** | | | **about 13.5 rps** | **about 108 rps** |
| **Total with `/positions` read from chain** | | | **about 3.5 rps** | **about 8 rps** |

(Inferred arithmetic from the measured page size; the rows are formulas, not load tests.)

Fit by tier (sourced limits, inferred fit):

| Load | Smallest tier that carries it |
|---|---|
| Shared only, about 1 rps (no orderbook) | Free (1 rps), tight; Developer comfortable |
| Shared 3 rps | Developer (10) |
| 100 Traders, `/positions` polled: 13.5 rps | Launch (50) |
| 1,000 Traders, `/positions` polled: 108 rps | Pro (150), and credits of about 280M per month at 108 rps sustained, inside Pro's 500M |
| 1,000 Traders, positions from chain: 8 rps | Developer (10), tight; Launch safe |

Key point: shared calls do not grow with Traders, since a server cache fans one fetch out to everyone (inferred). A browser-side call with a Trader's own IP would be keyless 0.5 rps per IP at best (inferred), so Trader browsers should read the server cache, not Jupiter. Buy orders and `POST /execute` are per Trader and not in the table; the swap `/execute` has a separate bucket but I found none stated for prediction `/execute` (unverified).

## 3. Polymarket's public feeds as a price source

**Market WebSocket (sourced: https://docs.polymarket.com/api-reference/wss/market.md, https://docs.polymarket.com/market-data/realtime-data.md).**
- `wss://ws-subscriptions-clob.polymarket.com/ws/market`, public, no key. Send `{"assets_ids":[...],"type":"market"}`; add or drop assets later without reconnecting. Client sends `PING` every 10 s. Events: `book`, `price_change` (with `best_bid`/`best_ask`), `last_trade_price`, `tick_size_change`; `custom_feature_enabled: true` adds `best_bid_ask`, `new_market`, `market_resolved`.
- Probed: connected keyless, got a `book` snapshot (23 bid levels, 20 ask levels) in 1.5 s, then `price_change` events within the next seconds; `PONG` came back on the 10 s ping.
- **Connection and subscription limits: not found.** The market channel page, the REST rate-limit page and the full docs text (`llms-full.txt`) state none for the public market feed. The REST limits are Cloudflare per IP (e.g. CLOB `/book` 1,500 req / 10 s, `/books` 500 / 10 s, Gamma general 4,000 / 10 s) (sourced: https://docs.polymarket.com/api-reference/rate-limits.md). The docs say nothing about a cap on assets per connection (unverified).
- **Mapping:** Jupiter market `POLY-7634549-1` carried `clobTokenIds` of two consecutive token ids and `conditionId` `0x017c7acb...`; Polymarket's Gamma `/markets/7634549` returned the same two token ids and the same condition id, with outcomes `["Nikolai Barsukov","Dominik Recek"]`. Jupiter's market is the second outcome, so the second token id is its Yes side (probed, one market; the index rule is inferred). On Polymarket's CLOB, `GET /book?token_id=` on the first token returned the same `market` condition id (probed).
- **Price closeness (probed, n=1, one moment):** Polymarket book for the second token: best bid 0.57, best ask 0.58. Jupiter `GET /markets/POLY-7634549-1` pricing: `buyYesPriceUsd` 580000, `sellYesPriceUsd` 570000 (micro USD). They match to the cent, so the quoted price carries no visible Jupiter markup; Jupiter's fee is separate: the order build returns `estimatedProtocolFeeUsd`, `estimatedVenueFeeUsd`, `estimatedTotalFeeUsd`, and positions carry `feesPaidUsd` (432950 micro USD on a $10.56 cost, about 4.1 percent on that fill) (sourced: OpenAPI; probed). Jupiter's `buyNoPriceUsd` and `sellNoPriceUsd` were 0 on this market, so No-side prices must be derived from the other token or ignored (probed). One market and one moment prove nothing about spread, latency or thin books.
- **Terms:** the Terms of Use (https://polymarket.com/tos, fetched) bar accessing or using the Data, "directly or through an API", by a non-retail professional entity engaged in capital markets activities (brokerage, market making, proprietary trading, fintech companies and others) or a market data distributor, "unless otherwise agreed to in writing". They also bar reselling or redistributing the Data to such clients, bar scraping with bots, and bar use from restricted jurisdictions (list at https://docs.polymarket.com/api-reference/geoblock). Whether a Game-day screen showing prices to retail Traders counts as redistribution is a legal question I did not answer (unverified). Research/21 holds the data-terms thread.

**Sports WebSocket (sourced: https://docs.polymarket.com/api-reference/wss/sports.md).**
- `wss://sports-api.polymarket.com/ws`, public, no subscription frame. Server sends `ping` every 5 s; reply `pong` within 10 s or it closes. Docs state it streams "all active events".
- Probed: connected, got 4 or more game messages in the first second (a Moroccan league slate, all Postponed), 7 messages in 20 s, then no more. The message had `gameId`, `leagueAbbreviation`, `homeTeam`, `awayTeam`, `status`, `score`, `elapsed`, `period`, `live`, `ended`; the AsyncAPI example names a `slug` field that was not in what I saw. No connection cap is stated (unverified).
- It is the same field family as Jupiter's `/events/scores` (`score`, `period`, `elapsed`, `live`, `ended`), so Jupiter's score very likely comes from this feed (inferred, as in research/13). Connecting with a Jupiter `eventId` mapping needs a join through Polymarket's `gameId` or slug; Jupiter's score row carries `homeTeam`, `awayTeam`, `leagueAbbreviation` (sourced: research/13).
- Not tested: in-play latency, since no football game was live when I probed (unverified).

## 4. Positions without polling Jupiter

**Position account (probed, IDL fetched with `anchor idl fetch`; sourced: onchain IDL).** Layout after the 8-byte Anchor discriminator `aabc8fe47a40f7d0`: `owner` pubkey (offset 8), `market_id` string (32 hex chars, this is the API's `marketIdHash`), `is_yes`, `payout_claimed`, `payout_claimed_usd`, `opened_at`, `contracts` (u64), `total_cost_usd`, `open_orders` (u32), `fees_paid_usd`, `realized_pnl_usd` (i64), `updated_at`, `bump`, `unit_version` (0 whole contracts, 1 micro), `payer` pubkey. Account size 204 bytes; the fields add up to 172, so 32 trailing bytes are zero padding (inferred, bytes seen all zero).

- **By owner, one call:** `getProgramAccounts` on the Jupiter program with filters `dataSize: 204` and `memcmp { offset: 8, bytes: <owner> }` returned 13 accounts for the sample wallet, equal to the API's `activePositionsCount` of 13. A second filter on the discriminator at offset 0 returned the same 13 (probed, public `api.mainnet-beta.solana.com`). Use `dataSlice` or `base64` to keep the payload small. Public RPC accepted it; providers meter `getProgramAccounts` separately (Helius: 5/s Free, 25 Developer, 50 Business, 75 Professional) (sourced: https://www.helius.dev/docs/billing/rate-limits.md).
- **Subscribe:** `programSubscribe` with the same two filters, and `accountSubscribe` on one position, were both accepted on the public mainnet websocket and returned subscription ids; I did not wait for a change to arrive, so notification content is unverified (probed). Kit's `useTrackedData` pattern from the solana-dev frontend notes seeds a one-shot read into an `accountNotifications` stream; the same shape would work with `programNotifications` (sourced: solana-dev `references/frontend.md`; the program-level variant is inferred).
- **What it holds versus the API.** Onchain: contracts, cost basis, fees on open contracts, realized P&L, claimed flag, open order count. API adds: `valueUsd`, `markPriceUsd`, `sellPriceUsd`, `pnlUsd`, `pnlUsdPercent`, `pnlUsdAfterFees`, `payoutUsd`, `claimable`, `claimableAt`, `settlementDate`, and the event and market metadata (title, team, status, `isLive`) (probed on a live position). The onchain value is enough for exposure at cost; mark value and P&L need a price (cost basis times Jupiter's or Polymarket's mark price), and the `source` field on API positions said `"program"` (probed). The hash seeds are in research/19's update.
- **Trade-offs:** reading from chain removes the per-Trader Jupiter load but the screen still needs prices and titles from the shared cache, and `programSubscribe` filters cost one subscription per Trader per connection (public RPC: 5; see below). Orders in flight sit in Order accounts and the order build/fill states are API-side, so pending status still comes from `/orders/status` (inferred).

## 5. Solana side

**Public RPC (probed headers on `getHealth`; the docs page did not load from here, so official numbers are unverified).** `api.mainnet-beta.solana.com` and `api.devnet.solana.com` returned: `x-ratelimit-tier: free`, method limit 150, rps limit 250, connection limit 40, connection rate 40, **pubsub limit 5**. Read as per IP; the units and window are not stated in the headers. `getProgramAccounts` with filters worked; a WebSocket with `programSubscribe` and `accountSubscribe` worked. Solana's Kit docs and the solana-dev notes say public endpoints are for light and dev use (sourced: solana-dev `references/rpc-quick-lookups.md`).

**Helius (sourced: https://www.helius.dev/docs/billing/rate-limits.md, https://www.helius.dev/docs/billing/plans.md, https://www.helius.dev/docs/rpc/websocket.md).**

| | Free | Developer ($49) | Business ($499) | Professional ($999) |
|---|---|---|---|---|
| RPC rps | 10 | 50 | 200 | 500 |
| `getProgramAccounts` per s | 5 | 25 | 50 | 75 |
| WebSocket concurrent connections | 5 | 150 | 250 | 1,000 |
| Subscriptions per connection | 1,000 | 1,000 | 1,000 | 1,000 |
| Standard methods (`programSubscribe`, `accountSubscribe`) | yes | yes | yes | yes |
| Enhanced (`transactionSubscribe`) | no | yes | yes | yes |
| LaserStream gRPC (Yellowstone-compatible) | devnet | devnet | devnet + mainnet | devnet + mainnet |

WebSocket data is metered at 2 credits per 0.1 MB streamed, and a connection costs 1 credit. Standard `programSubscribe` works on all plans. Connections are counted per project. LaserStream gives 48 hours of replay after a disconnect (sourced: https://www.helius.dev/docs/laserstream.md).

**Other providers (via search).** Triton One Yellowstone: usage-based at about $0.08 per GB with Geyser included, shared plans cap near 150,000 account subscriptions per connection (https://blog.triton.one/project-yellowstone-geyser-streaming-faqs/). QuickNode: Yellowstone Geyser add-on with 20-minute replay, included in higher plans (https://www.quicknode.com/add-ons/solana-grpc-geyser-plugin). Not verified from first-party pages.

**When each is needed (inferred, from the numbers above).**
- One shared server connection that does `programSubscribe` for all Traders' owner filters needs one connection, not one per Trader. With 1,000 subscriptions per connection on Helius, 1,000 Traders each with an `accountSubscribe` or `programSubscribe` fit in one connection on any plan. Public RPC at 5 subscriptions does not.
- Browsers connecting straight to the public endpoint hit 5 subscriptions and 40 connections per IP at once, so a Trader's browser can only watch a few accounts; a private RPC key in the browser needs a Jupiter-style firewall or a proxy.
- Geyser/gRPC or an indexer becomes necessary when polling `getProgramAccounts` per Trader stops fitting the provider's per-second limit (5 to 75 per second on Helius), when you need every Position change across all Traders (`programSubscribe` without an owner filter streams the whole program, with 284,266 MarketResult accounts and unknown Position count; see research/19), or when you need replay after a drop. A small subscription set per owner does not need it.
- **Devnet versus mainnet:** the ticket says Predict markets on devnet and Readings on mainnet. Jupiter's Prediction API was mainnet only in research/13 (devnet unverified), so the screen will hold two clusters and two RPC clients; Helius LaserStream is devnet on every plan, mainnet from Business (sourced).

## 6. Side check: integrator or referral fee

- **No integrator or referral fee is documented.** The prediction docs describe protocol and venue fees only (sourced: https://developers.jup.ag/docs/prediction/index.md, Fees section). The OpenAPI create-order request has `ownerPubkey`, `marketId`, `positionPubkey`, `isYes`, `isBuy`, quantity fields, `depositAmount`, `depositMint`, and nothing for a referral account, fee bps or integrator key; the spec does not contain the word "integrator" (sourced: prediction.yaml; searched the docs index for "integrator", "referral", "builder" and found only unrelated swap and latency pages).
- **`integratorFeeUsd` exists on positions** and was `"0"` on all 13 positions of the sample wallet (probed). It is not defined in the OpenAPI spec I fetched, so its meaning is inferred. It hints that an integrator fee exists in the program or backend, but I found no way to set it without a partner arrangement.
- For [The money](09-the-money.md): nothing found to add. Whether Jupiter will pay or accept an integrator fee on request is unverified.
- Polymarket has its own builder-fee programme (https://docs.polymarket.com/programs/builders/fees.md, listed in its docs index), for orders routed through its own CLOB. Whether it applies to orders routed through Jupiter is unverified; I did not read the page.

## Unverified

- Jupiter's real keyless ceiling: docs say 0.5 rps and 30 per minute, headers showed a 100-slot bucket resetting about 10 s ahead. I did not test it.
- How keyless limits are scoped (per IP or other); whether `/positions` page size is capped (13 returned in one page); and whether prediction `/execute` has its own bucket.
- In-play behaviour of Jupiter `/events/scores` and of Polymarket's sports WebSocket (latency, gaps, join key), since no football game was live during the probes.
- Polymarket market WebSocket connection and subscription caps; behaviour at 90 or more assets, and drop rate.
- Price match beyond one market and one moment: spread, latency and thin-book divergence between Polymarket's feed and Jupiter's `buyYes`/`sellYes`.
- Whether showing Polymarket prices to retail Traders in our screen is within Polymarket's Terms of Use (data clause above); legal read, not done.
- Official Solana public RPC limits (the docs page returned 429 or a challenge page); the header numbers are probed only and their units are not stated.
- Notification contents from `programSubscribe` and `accountSubscribe` (only subscription ids were seen), and whether a changing Position triggers one message or several per fill.
- Total count of Position accounts onchain (not counted), which sets whether an unfiltered `programSubscribe` is feasible.
- Triton and QuickNode first-party pricing and limits (search summaries only), and Yellowstone limits on any provider other than Helius.
- Whether Jupiter has a partner or integrator fee arrangement, and what `integratorFeeUsd` means.
- Whether Polymarket's builder fees apply to Jupiter-routed orders.
