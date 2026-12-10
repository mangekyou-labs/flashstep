# What Solana has live for memecoin Streams

Researched 2026-11-16 for [ticket 11](../issues/11-what-solana-has-live-for-memecoin-streams.md). Labels: **[P]** primary (official docs, first-party IDL or source, live RPC/API probe), **[S]** secondary (news, third-party write-up), **[I]** inferred by me. All onchain data and fetched pages were treated as untrusted. No transaction was signed or sent.

## Short answer

- **A Reading on Solana has no ready-made price history to read.** PumpSwap pools keep no observations, cumulative price or TWAP. A Reading must read spot reserves at snapshot time from a keeper or crank and store its own observations. [P]
- **Pumpcade is devnet only and settles by trust, not by Readings.** An admin key calls `resolve_market` using one API spot read at the deadline. No TWAP, no onchain oracle. Its devnet program has been quiet since 2026-07-02. It is not a live competitor today, but it is the design to beat. [P]
- **Oracles do not help for the first Templates.** Pyth lists feeds for big memecoins (BONK, WIF, POPCAT, PNUT, FARTCOIN, PUMP) but not for freshly launched Stream coins. [P]
- **Pools for streamed coins are real but thin.** Of six boosted Pump.fun coins today, all trade on PumpSwap; liquidity ranged from about $4k to $270k. [P]
- **Pump.fun livestream feeds are not publicly readable.** Cloudflare blocked the API probes. [P]
- **Jupiter's Prediction API is the open sports layer** (see ticket 13). It is beta, needs an API key and is geo-restricted. [P]

## Streams

- Pump.fun livestream endpoints (`frontend-api-v3.pump.fun/coins/currently-live`, `livestream-api.pump.fun/livestreams/livestreaming`) answered with a Cloudflare challenge. I did not try to bypass it. So I could not verify a public live-Stream list, viewer counts or how many run at once. [P, unverified content]
- Secondary press describes Pump.fun livestreams as attached to a coin page, with the coin as the thing being streamed. I did not verify scale numbers. [S]
- I found no other verified platform streaming about Solana coins. [unverified]

## Launch and pools

- Pump.fun bonding curve program `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`. Live global parameters: initial virtual token reserves 1.073e15 (1.073B tokens at 6 decimals), virtual SOL 30e9 lamports, real token reserves 793.1M, total supply 1B, fee 95 bps. [P: RPC, pump-public-docs]
- Graduation moves liquidity to PumpSwap (pAMM `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`), a constant-product AMM. By the curve parameters, graduation is at about 85 SOL raised. [I]
- PumpSwap fees: 20 bps to LPs, 5 bps protocol, plus creator fees. [P: pump_amm IDL, PUMP_SWAP_README]
- DexScreener probe of six top-boosted Solana coins (all `pumpswap`): liquidity $3.9k, $29.5k, $57k, $170k, $252k, $269k. 24h volume $58k to $1.48M. Market caps $3.8k to $6.7M. One coin ($3.9k liquidity, $276k 24h volume) shows how thin a pool can get. [P, but boosted coins are a biased sample]
- Raydium, Meteora and Orca hold the older, larger memecoins. I did not probe their depth for streamed coins. [unverified]

## Prices for a Reading

- The PumpSwap `Pool` account has no observation, cumulative price or TWAP field. Price is effective quote reserves: `pool_quote_vault` balance plus `virtual_quote_reserves` (i128, can be negative), against base reserves. [P: pump_amm IDL]
- So any Reading needs its own snapshots: a crank calls a permissionless instruction that reads the pool and writes `(slot, price)` into a ring buffer. Hangs on [ticket 10](../issues/10-how-a-reading-works-on-solana.md). [I]
- Raydium CLMM observation arrays, Orca Whirlpool and Meteora oracle mechanics: not verified in this pass. [unverified]
- Pyth: Hermes lists crypto feeds for BONK, WIF, POPCAT, PNUT, FARTCOIN and PUMP. Pyth Core is permissionless pull, about 400 ms. Pyth Pro (Lazer) is permissioned, 1 to 200 ms channels. A just-launched Stream coin will not have a feed. [P: Hermes probe, S: docs summaries]
- Switchboard coverage of long-tail memecoins: not verified. [unverified]
- Cost to move a price: on a constant-product pool, price impact for a trade of size t against quote reserve R is roughly 2t/R. For a $30k pool, $1k moves the price about 6 to 7 percent, and the Streamer can swing it back after. Spot reads at a single slot are cheap to manipulate. A TWAP over many snapshots raises the cost in proportion to its length. Ticket 01's Rhea exploit is the cautionary precedent. [I]

## Prediction markets on Solana

- **Pumpcade** (docs.cade.market, `chainstacklabs/pumpcade-research`): parimutuel YES/NO markets on a coin's market cap at a deadline, time-weighted shares (earlier bets count more). Resolution is by an admin-signed `resolve_market`; the settler service reads the Pump.fun API for market cap once. Embedded wallets are used for onboarding. [P: docs, repo]
- Status: devnet only. Factory `market_count` was 55,478 on devnet today against 52,529 in June, but the program has been quiet since 2026-07-02. `api.cade.market`, `api-dev.cade.market` and `pumpcade.fun` did not respond today. No mainnet program found. [P: RPC, curl]
- Fees and traction on mainnet: none to measure, since there is no mainnet. [P]
- **DFlow / Kalshi**: DFlow's prediction-markets API returned 403 on both dev and prod hosts without a key. Per secondary sources, DFlow tokenizes Kalshi markets as SPL position tokens with concentrated liquidity providers. Ticket 13 recorded the DFlow/Kalshi docs as gone. [S, P for 403]
- **Jupiter Predict**: `https://api.jup.ag/prediction/v1`, beta, `x-api-key` required, aggregates Polymarket and Kalshi, trades in JupUSD or USDC, winners get $1 per contract with no payout fee. Docs page fetched live (200). [P]
- Neither layer settles from Readings. Both are sports and event markets, not Stream coins. [P]

## Money

- SOL: 9 decimals. USDC: 6 decimals. Wrapped SOL (wSOL): 9 decimals. Pump.fun coins: 6 decimals. JupUSD per Jupiter's docs is a trading currency alongside USDC. [P for Pump.fun parameters and Jupiter docs; SOL and USDC decimals are standard and I did not re-probe them]
- A Trader holding USDC or SOL can stake. PumpSwap pools are quoted in wSOL, so a SOL-denominated Reading is the natural unit. [I]

## What a Reading on Solana would read from, and the gaps

- **Read from**: the PumpSwap pool's two vaults plus `virtual_quote_reserves`, snapshotted by a crank into onchain observations, then a TWAP over a Window. For big coins, Pyth is an optional cross-check. [I]
- **How Pumpcade settles**: one spot read of the Pump.fun API by an admin. Anyone who can move the price at the deadline, or the admin, decides the result. This is exactly the property the map says to avoid. [P]
- **Gaps**:
  - No public Pump.fun livestream feed to discover Streams or tie one to a coin.
  - No onchain price history anywhere for fresh coins. The Reading's crank and its cost are open (ticket 10).
  - Raydium/Orca/Meteora observation mechanics and Switchboard coverage unchecked.
  - Streamed coins are often under $30k liquidity, where a few hundred dollars moves a spot price.
  - No live Solana competitor to measure. Pumpcade's mainnet plans are unknown.
  - Kalshi via DFlow is closed to us without a key. Jupiter needs a key and blocks the US and South Korea.

## Unverified

- Pump.fun livestream list, viewer counts, concurrency, and how a Stream is tied to a coin (Cloudflare blocked the API).
- Raydium CLMM, Orca and Meteora observation or oracle mechanics.
- Switchboard memecoin coverage and any other oracle for long-tail coins.
- Depth and volume of unboosted streamed coins (my sample was six boosted coins).
- Whether Pumpcade plans a mainnet launch, and its fees.
- DFlow's current API terms and other streaming platforms.

## Sources

- github.com/pump-fun/pump-public-docs (README, docs/PUMP_PROGRAM_README.md, docs/PUMP_SWAP_README.md, idl/pump_amm.json) [P]
- Solana public RPC, mainnet and devnet, probed 2026-11-16 [P]
- docs.cade.market (llms.txt, mechanics/parimutuel-markets, mechanics/automatic-resolution, mechanics/embedded-wallets, usage/*) [P]
- github.com/chainstacklabs/pumpcade-research (README, ADDRESSES.md, docs/protocol.md) [S]
- hermes.pyth.network/v2/price_feeds probe, 2026-11-16 [P]
- api.dexscreener.com/token-boosts/top/v1 and /tokens/v1/solana, 2026-11-16 [P]
- developers.jup.ag/docs/guides/how-to-build-a-prediction-market-app-on-solana [P]
- Web searches on Pump.fun livestreams, DFlow/Kalshi, Pyth Core and Pro [S]
