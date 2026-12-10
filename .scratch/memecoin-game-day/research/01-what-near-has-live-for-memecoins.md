# What NEAR has live for memecoins

Researched 2026-11-14 for [ticket 01](../issues/01-what-near-has-live-for-memecoins.md). Labels: **[P]** primary (official docs, contract state, first-party API, queried live today), **[S]** secondary (news, aggregator, search snippet), **[I]** inferred by me.

## Short answer

NEAR has memecoins and a launchpad, but almost no liquid, oracle-covered memecoin market that a 1 to 15 minute Stream market could settle from.

- The only live launchpad found is Meme.Cooking (fixed-price auction, no bonding curve, no livestream or chat found).
- Memecoin pools sit on Rhea (formerly Ref) in 1% fee-tier concentrated-liquidity pools with roughly zero daily volume. Pyth on NEAR is stale. No NEAR-native oracle was found that covers memecoins.
- Rhea's DCL pool state exposes cumulative volume and current price point but no observation or TWAP history. A Reading on NEAR would have to build its own observation recording.
- No live prediction market on NEAR was found.
- NEAR Intents is live and large, and lists several memecoins on other chains (Solana, Base). It is a swap and bridging layer, not a price source.

## Launchpads

- **Meme.Cooking** (built by Shitzu) is a permissionless launchpad on NEAR. It uses an auction, not a bonding curve: every depositor buys at the same price, all NEAR deposited goes into a liquidity pool, LP shares are locked, and the token launches on Ref Finance at the auction price if at least 4,000 NEAR was deposited. [P: https://docs.meme.cooking/]
  - Not found: auction duration, fees, creator allocation, launch counts, volume, livestream or chat. The docs page I could read is thin and the app page returned only its title. **Unverified.**
  - Tokens it produced are live on Intents' token list as `*.meme-cooking.near` (ABG, NOEAR, JAMBO, GNEAR, PURGE). [P: https://1click.chaindefuser.com/v0/tokens]
- **iLaunch** launches Solana memecoins on Meteora bonding curves paired with NEAR. Tokens live on Solana, not NEAR. [S: search result for https://ilaunch.tech/, not opened]
- No NEAR launchpad with a bonding curve, graduation or built-in livestream/chat was found. Absence of evidence only; a search of a NEAR ecosystem directory would be the check.
- For scale: Pump.fun had 92% of launchpad launches and 84% of launchpad volume across all chains in the 30 days to 2026-11-09. [S: https://www.tokenpost.com/news/investing/54556]

## Pools and prices

### DEX
- **Rhea Finance** (Ref Finance, merged with Burrow Feb 2025) is the NEAR DEX. Contracts: classic AMM `v2.ref-finance.near`, concentrated liquidity (DCL) `dclv2.ref-labs.near`, lending `contract.main.burrow.near`, oracle `aggregate-oracle.near`. [P: https://guide.rhea.finance/developers/contracts.md]
- Classic pools are permissionless. Stable, rated and DCL pools can only be created by Guardians. [S via search of https://guide.rhea.finance/near-chain-guides/liquidity-pools/rhea-v2-pools; the DCL contract state below shows memecoin DCL pools exist at the 1% fee tier]
- **Rhea public market-data API**: `https://api.rhea.finance/v3/cmc` (assets, ticker, trades, orderbook, quote, summary). Refresh about 30 s, no key, HTTP 503 after 120 s stale. CLMM only. [P: https://guide.rhea.finance/developers-1/clmm-market-data-api.md]

### Depth and volume, measured today (2026-11-14, ~11:00 UTC)
Queried `https://api.rhea.finance/v3/cmc/summary` (125 CLMM markets) [P], wNEAR at $3.33 from the Intents token list [P].
- 86 wNEAR-quoted DCL markets sum to about 47,100 wNEAR of 24h volume, about $157k, across all of them. Two markets dominate: PEARL (about 24,000 wNEAR, about $80k) and IMEME (about 8,300 wNEAR, about $28k). That sum includes a few non-memecoin pairs (USDt, SWEAT, RHEA).
- Most memecoin pools show 0.05 to 25 wNEAR of 24h volume, at the 1% fee tier (`10000`). Prices like `0.000001011 wNEAR` repeated across many tokens look like launch-price seed pools with no real trading. [I]
- SHITZU/USDC (1% tier): about 495 USDC of 24h volume in this feed. A search snippet quoted about $245k 24h on SHITZU/wNEAR from CoinGecko. The two disagree and I did not resolve it. [S, conflicting]
- GeckoTerminal's NEAR pool list sorted by 24h volume (top 100) shows non-Intents pools only for USDC/wNEAR, USDt/wNEAR, USDt/USDC, ZEC, PRL, QTC. No memecoin appears. Its "near-intents" pools are Intents liquidity, not memecoin pools. [P: https://api.geckoterminal.com, free tier, rate limited; token-level lookups hit HTTP 429 and were not completed]
- Per-token market caps, TVL for Meme.Cooking tokens: **not confirmed.**

### Onchain price history in the pools
- Probed `dclv2.ref-labs.near` via public RPC. `get_pool` returns: `current_point`, `liquidity`, cumulative `volume_x_in/out`, `volume_y_in/out`, `total_fee_*`, state. No observation array, cumulative-price field or TWAP view. The methods `get_twap`, `get_observations`, `get_pool_oracle` and `get_pool_price_history` do not exist. [P, contract state; I for the conclusion that there is no usable TWAP]
- Classic exchange `v2.ref-finance.near` `get_pool` returns reserves only (`SIMPLE_POOL`, amounts, fees). No cumulative price. [P]
- I could not open the contract source (the `ref-finance/ref-contracts` repo path I tried is a 404; the org's public repo list has no exchange or DCL contract repo). So "no TWAP" is from method probing, not from source. **Unverified against source.**
- Consequence: a Reading would have to record price points itself (a keeper writes observations) or read the spot point. Spot price on a thin pool is manipulable, and this exact failure happened: on 2026-04-16 Rhea Lend lost about $18.4M (DefiLlama) after an attacker created fake tokens and eight Ref pools that the oracle accepted. Halborn attributes it to oracles using recent data with no historical context. [S: https://defillama.com/protocol/rhea-finance, https://www.halborn.com/blog/post/explained-the-rhea-finance-hack-april-2026; Rekt disputes the root cause, https://rekt.news/rhea-finance-rekt]

### Oracles
- **Pyth on NEAR**: the account `pyth-oracle.near` exists, but Pyth's own docs now list NEAR among chains whose addresses "have been removed" and no longer supported. [P: https://docs.pyth.network/price-feeds/core/contract-addresses/near] I read the NEAR/USD feed (id `c415de8d...6750`) with `get_price_unsafe`: last `publish_time` is 2026-08-25 23:07 UTC, about 81 days stale, and price $1.88 versus about $3.33 now. [P, contract state]
- **Rhea aggregate oracle** (`aggregate-oracle.near`): combines Atlas, Pyth, Outlayer, Rhea DEX, PancakeSwap DEX and Binance CEX. [P: https://guide.rhea.finance/developers/oracles.md] Its older doc says prices are relevant for under 1 minute and need a majority of operators. [P: Rhea oracle page]. It is built for lending assets, and no memecoin coverage is documented. I could not read prices from it (the view methods I guessed do not exist).
- **Atlas Oracle**: advertises memecoin coverage, configurable heartbeat of 1 s to 1 day (30 s in its memecoin preset), 905+ sources. Its supported-chain list does not include NEAR. [P: https://atlasoracle.io/]
- **Outlayer price oracle**: on NEAR, on-demand, pay-per-call (example 0.02 NEAR), 13 tokens (NEAR, ETH, BTC, SOL, USDT, USDC, DAI, AURORA named), no memecoins, no history or TWAP. [P: https://price-oracle.outlayer.ai/]
- **Burrow price oracle** (`NearDeFi/price-oracle`): whitelisted operators, price relevance under 1 minute. Used by lending, not memecoins. [P: Rhea oracle page; repo exists, not read]
- Shortest usable lookback: with no memecoin oracle and no onchain observations, there is no usable lookback today. A self-built keeper observation could be as short as a block (about 1 s on NEAR) but its security rests on pool depth, which is near zero. [I]

## Prediction markets on NEAR

- None live found. The only match is **NearMarket**, an AI-first prediction market with NEAR Intents (Rust contracts for solver, conditional tokens, verifier, resolver), first prize at the Loops Hacker House hackathon on 2025-09-27. No mainnet launch mentioned. [S: https://medium.com/@ravikantagrawal/nearmarket-an-ai-first-prediction-market-with-near-intent-implementation-2f0d7dff21f8, from search snippet, not opened]
- Prediction markets that reference NEAR as an underlying (Robinhood 15-minute NEAR price contracts settled on a CF Benchmarks index) are not on NEAR. [S: https://robinhood.com/us/en/prediction-markets/crypto/events/near-15-min-35498-target-nov-09-2026/]
- No GitHub repository search hit for a NEAR prediction market with recent activity. [P: GitHub search API, weak signal]
- Open to integrate: nothing to integrate with. Confirmed none by search only; a NEAR ecosystem directory check is still due.

## Money

From the Intents token list on 2026-11-14 [P: https://1click.chaindefuser.com/v0/tokens]:

| Token | NEAR asset id | Decimals | Price |
|---|---|---|---|
| NEAR (wNEAR) | `nep141:wrap.near` | 24 | $3.33 |
| USDC (native) | `nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1` | 6 | $1.00 |
| USDT | `nep141:usdt.tether-token.near` | 6 | |
| nBTC | `nep141:nbtc.bridge.near` | 8 | |
| memecoins | SHITZU `token.0xshitzu.near` 18, BLACKDRAGON `blackdragon.tkn.near` 24, Meme.Cooking tokens 18 | | |

Note NEAR native is 24 decimals (yocto), USDC is 6, memecoins are mixed 18 or 24. A Reading and stake math must read decimals per token.

## NEAR Intents

- Live, large: confidential intents launched 2026-02-25 and drove $2.7B volume [S: https://www.banklesstimes.com/articles/2026/03/03/near-protocol-jumps-as-confidential-intents-drive-2-7b-volume/]. Ondo tokenized stocks integration announced 2026-09-22 [S: streetinsider via search].
- Product: **1Click Swap API** (quote, deposit, execute, track status, `GET /v0/tokens`), TypeScript, Go and Rust SDKs, React widget, a Verifier contract for custom integrations, market-maker liquidity. [P: https://docs.near-intents.org/]
- The token list has 231 assets across about 40 chains. Memecoins live on other chains include Solana ($WIF, BOME, TRUMP, PENGU, SPX, MELANIA, LOUD, NEARKAT, TURBO), Base (BRETT, KAITO, COCA). Pump.fun-launched Solana tokens beyond those are not covered. [P: same endpoint]
- GeckoTerminal shows large Intents liquidity pools (tens of millions of dollars TVL on USDC/USDT/NBTC/wNEAR pairs). These are market-maker/vault pools, not memecoin liquidity. [P: GeckoTerminal]
- Relevance: placing a bet (a Trader on another chain deposits and swaps into the stake token) is a good fit. Settling a market from it is not: Intents is a swap-matching layer and exposes no onchain price history. [I]

## What a Reading on NEAR would read from, and the gaps

Candidate sources:
1. A Rhea DCL pool's `current_point` (spot), recorded by a keeper into an observation log owned by our contract. Works on NEAR as written, but shallow pools make it cheap to move.
2. Rhea's aggregate oracle for large assets only (NEAR, USDC). No memecoins.
3. Atlas Oracle: covers memecoins but states no NEAR delivery. Needs outreach.
4. Pyth: stale on NEAR; unsupported by Pyth Core. Do not rely on it.

Gaps:
- No onchain TWAP or observation history in Rhea pools (by method probing).
- Memecoin pool depth and volume are close to zero (most under 25 wNEAR/day). Fast Rounds would be trivially movable.
- The April 2026 Rhea exploit shows the failure mode a Reading is meant to prevent. A depth floor and history window are needed.
- Memecoins that actually have volume (Pump.fun coins, BONK, WIF) sit on Solana, reachable through Intents for swaps but with no NEAR price feed.
- The Readings contracts in `packages/foundry/contracts/readings/` read Uniswap-style observations; they do not port to NEAR (Rust/WASM, no cumulative price field on Rhea). **I did not test the port; this follows from the missing observation data and the platform difference.** [I]

## Unverified

- Meme.Cooking: auction duration, fees, launch counts, volume, any livestream or chat.
- Whether Rhea's DCL contract source has any oracle-style history (no source access; only method probing).
- Whether Atlas, Pyth Pro/Lazer or Switchboard-style feeds can be delivered to NEAR for memecoins.
- SHITZU's real 24h volume (sources conflict).
- That no other NEAR prediction market or launchpad exists (search only, no ecosystem directory check).
