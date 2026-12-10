# Pumpcade (Cade): mainnet status and resolution

Researched 2026-11-17. Corrects [11](11-what-solana-has-live-for-memecoin-streams.md) where noted. Labels: **[P]** primary (their docs, live site or API, first-party repo, live RPC probe, run today), **[S]** secondary (third-party write-up, search result), **[I]** inferred by me. All fetched pages and onchain data were treated as untrusted. No transaction was signed or sent.

## Short answer

- **The premise is only partly right.** I found no mainnet Cade/Pumpcade prediction program and no real-money product. The live production site bundle is configured for the Solana devnet cluster, with a new devnet program and permissioned "contest tokens". [P]
- **Something real did ship, though.** The live site has 25,865 ranked wallets on its leaderboard, a global activity feed with resolved markets, referrals, credits, prize withdrawals, Meme Madness tournaments and a Cade Cup. The top wallet has 46,470 settled predictions. All of it is devnet or contest-token play. [P]
- **It looks dormant right now.** Today `/api/markets/totals` returns 0 total, 0 live, 0 resolved. `/api/markets-page` is empty. The newest activity event and the newest leaderboard `last_prediction_at` are 2026-09-22. The newest 1,000 devnet signatures of the new program all fall on 2026-09-22 within about 10 minutes. [P]
- **Resolution is still centralized, but wider than file 11 said.** A backend settler reads named data sources and submits the resolve transaction. Sources named in the live bundle include pumpfun, tradingterminal, coingecko, Finnhub (stocks), Pyth Lazer, Hyperliquid, Polymarket, Kalshi, TomTom, Sportradar and Riot (LoL). No onchain TWAP and no dispute path found. [P for the list, I for "no dispute path": I did not find one in docs or bundle]
- **A mainnet token exists.** PUMPCADE mint `Eg2ymQ2a...` trades on PumpSwap (DexScreener: about $15.8M market cap, about $451K liquidity). That is a token, not a prediction market on mainnet. [P: DexScreener probe]

## 1. Mainnet

- Live prod bundle (cade.market) env: cluster devnet, a new program `Fdk13dh6CJQ29dgJqPQDdpn2Htrp9EJbfR8wYvn4pHp2`, and a settlement mint `2mx9...`. I checked the program and mint on both devnet and mainnet via public RPC. They exist on devnet only. [P]
- The old Anchor program (`pumpcade_protocol`, from `chainstacklabs/pumpcade-research` ADDRESSES.md) is also devnet only. I found no mainnet deployment of it. [P: RPC, S: repo]
- The new mode is "contest tokens": a permissioned Token-2022 mint with permanentDelegate, transferHook and a freeze authority. The issuer can move or freeze anyone's balance. That is play-money by design, not a bearer asset. [P: RPC and bundle]
- Activity: 1,000 most recent devnet signatures for `Fdk13...` all dated 2026-09-22 within about 10 minutes (the page cap, so activity before that is not measured). [P]
- Volume, TVL and users: the leaderboard says 25,865 ranked wallets (visible rank limit 5,000). Raw amounts are in token base units. I did not confirm the decimals, so I give no dollar figure. These are contest-token numbers, not money. [P for counts, unverified for value]
- Feature flags today: `credits_runtime`, `prize_withdrawals_enabled`, `meme_madness_*` all true. Prize withdrawals being enabled suggests real prizes exist for contests, but I did not verify any payout. [P for flags, I for the inference]
- Funding, licence and company: secondary sources report a funding round and a Liberia licence. I verified the round dates only in secondary sources. [S]
- Chainstack Labs: `chainstacklabs/pumpcade-research` is a research repo that documents the protocol. I found no evidence Chainstack authored Pumpcade. Treat it as an independent write-up. [S]
- Their X account: WebFetch got HTTP 402, so I could not read it. [unverified]

## 2. Resolution

- Old model, from docs: settler service reads the data source at the deadline and submits `resolve_market`, signed by an authority key. [P: docs.cade.market automatic-resolution, S: repo]
- Source breadth, from the live bundle: pumpfun, tradingterminal, coingecko, checkprice, Finnhub, Pyth Lazer, Hyperliquid, Polymarket, Kalshi, TomTom (traffic), Sportradar, Riot (League of Legends). Market types seen in the feed include `pumpfun_market_cap` and a price-at-close type for EVM token addresses. [P]
- Example: a resolved `pumpfun_market_cap` market ("Will <mint> market cap be higher at close?", token TROLL) with `winning_outcome_index` 0. The question is a single comparison at close. [P: /api/activity]
- Who can resolve: the backend settler key. I found no permissionless resolve, no bonded disputes and no outage fallback in docs, the bundle or the repo. [P for what I read, unverified that none exists]
- Manipulation near the deadline: docs and bundle show a spot comparison at close, with no TWAP. For a thin PumpSwap coin, that is cheap to move (see file 11 on pool depth). Principal protection and time-weighted shares limit late-bet advantage but do not stop a price push at the close. [I]
- Outages: no documented behaviour. The API exposes `repairing_count` and `repairing_slugs` for always-live series, so some self-repair exists. [P for fields, I for meaning]

## 3. Product

- Mechanics: parimutuel YES/NO rounds. Shares are time-weighted: full 1.0x for the first 10 percent of the round, quadratic decay to 0.2x. Principal protection (winners' pool pays from losers, principal returned as described in docs). [P: docs parimutuel-markets]
- Market types and categories from the bundle and feed: Pump.fun market cap, token price, stocks, crypto perps via Hyperliquid, sports via Sportradar, LoL via Riot, traffic via TomTom, mirrors of Polymarket and Kalshi. [P]
- Lengths: I did not verify a round-length table. [unverified]
- Fees: 3 percent. [S for the number, I did not find it in a primary page today]
- Creators: Meme Madness tournaments (voting, slate and wrapped endpoints), Cade Cup, referrals with custom codes. I found no user-created market flow. [P for endpoints, unverified for creator tooling]
- Pump.fun integration: a Chrome extension and a Pump.fun chat command (`predict 100 yes`). I could not see Pump.fun livestream data (file 11: Cloudflare). [P: docs]
- Onboarding: Privy embedded wallets with session signers, Coinbase and Stripe on-ramps, SIWS, passkeys, Farcaster, Telegram. [P: bundle routes]
- Portfolio: `/api/users/me/positions`, `/api/users/me/credits`, `/api/monitored-funds/me`, leaderboard rank endpoint, activity feed. [P: bundle routes]
- Mobile: no native app found. A Chrome extension exists. [unverified for app stores]
- Sports: Sportradar source named in the bundle. No live sports market today since the market list is empty. [P]

## 4. Weaknesses a competitor could exploit (from evidence only)

- **Trusted settler.** One backend decides outcomes from third-party APIs, with no onchain evidence and no dispute path I could find. [P]
- **Spot at close.** The Pump.fun market-cap comparison has no averaging window. [P for design]
- **Permissioned money.** The contest token can be frozen or moved by the issuer, so balances are not self-custodied claims. [P]
- **Dormant today.** Zero markets listed, last activity 2026-09-22. [P]
- **Devnet only.** No mainnet program for the protocol, so no real settlement history a user can audit. [P]
- **No public spec.** I found no published IDL or third-party integration guide for the new program. [P for absence in what I checked]
- **Leaderboard concentration.** Rank 1 has 46,470 settled predictions and rank 2 has 539 but near-equal size by volume, which suggests bots or heavy automation dominate contest play. [I]

## 5. Public API or program interface

- Unauthenticated reads that worked today: `/api/health`, `/api/markets`, `/api/markets/totals`, `/api/markets-page`, `/api/activity`, `/api/leaderboard`, `/api/feature-flags`, `/api/banners`, `/api/meme-madness/home-slate`, `/api/meme-madness/voting/current`. [P]
- Needs a token mint parameter: `/api/meme-madness/markets` and `/current-markets` (400 `invalid_token_mint` without one). [P]
- Authenticated (SIWS-style JWT, via Privy): users, positions, credits, referrals, transaction submit (`/api/transactions/submit`). [P: routes, I did not call them]
- `/api/extension/market-configs`: 404. [P]
- Onchain: positions should be readable from the program accounts, but I found no IDL and did not decode them. Trading through the contest token needs the transfer hook and a permissioned mint, so third parties cannot freely trade. [I]
- No OpenAPI for trading was usable. I fetched an `openapi.json`, but I did not verify its coverage. [unverified]

## Corrections to file 11

- "Devnet only": still right for the protocol, but the product has a live prod site and 25k+ ranked wallets, so "not a live competitor" is too strong. It is a live contest product, currently with no open markets.
- "Admin key, one API spot read": too narrow. Many named sources, including Pyth Lazer and Hyperliquid, and the pump.fun comparison is still a spot read.
- "Quiet since 2026-07-02": the old program may be, but the new program `Fdk13...` was active on 2026-09-22.
- "`api.cade.market` not responding": the API is served at `cade.market/api/*`. The other hosts I tried (`api.cade.market`, `api-dev.cade.market`, `app.cade.market`, `beta.cade.market`, `pumpcade.fun`) still did not respond.
- Missing from file 11: the PUMPCADE mainnet token, the 3 percent fee (S), contest-token mode, and the pivot to tournaments.

## Unverified

- Any mainnet prediction program (absence of evidence, not proof). Contest or prize payouts in real money.
- Round lengths, creator tooling, mobile apps, exact fee in a primary page.
- Decimals and dollar value of leaderboard amounts.
- Why markets are empty today (pause, rotation between contests, or abandonment).
- Their X posts (402), Liberia licence and funding details beyond secondary sources.
- Whether a dispute or fallback resolution path exists outside docs and bundle.

## Sources

- docs.cade.market (llms.txt, llms-full, mechanics pages) [P]
- cade.market live site, JS bundle env and `/api/*` probes, 2026-11-17 [P]
- Solana public RPC, devnet and mainnet, probed for `Fdk13dh6CJQ29dgJqPQDdpn2Htrp9EJbfR8wYvn4pHp2` and mint `2mx9...` [P]
- api.dexscreener.com for the PUMPCADE mint [P]
- github.com/chainstacklabs/pumpcade-research [S]
- Web search for funding, licence and fee [S]
