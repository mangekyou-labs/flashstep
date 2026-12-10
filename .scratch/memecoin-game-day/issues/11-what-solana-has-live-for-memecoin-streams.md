# What Solana has live for memecoin Streams

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

What memecoin and livestream infrastructure is live on Solana mainnet today, and which parts could a Stream market settle from, plug into, or compete with?

Cover:
- **Streams**: Pump.fun livestreams (how a Stream is tied to a coin, any public API or feed for live Streams, viewer counts and how many run at once) and any other platform streaming about Solana coins.
- **Launch and pools**: the Pump.fun bonding curve and graduation to PumpSwap, plus where memecoin liquidity sits (PumpSwap, Raydium, Meteora, Orca). Typical pool depth and daily volume for a coin that is being streamed.
- **Prices for a Reading**: do these programs keep onchain price history or observations a TWAP could use (Raydium CLMM observations, Orca, Meteora, PumpSwap)? Do Pyth, Switchboard or other oracles cover long-tail memecoins, how fast do they update, and what is the shortest usable lookback? What does it cost to move a streamed coin's price for a few seconds?
- **Prediction markets on Solana**: Pumpcade's current status, mechanism, settlement source, fees and traction; Kalshi markets on Solana (DFlow, Jupiter) and any other live layer. Say which are open to integrate or read from.
- **Money**: the stake tokens a Trader actually holds (SOL, USDC, others) and their decimals.

End with what a Reading on Solana would read from, how Pumpcade settles, and the gaps.

## Solana skills

Call the solana-dev skill and use its rpc-quick-lookups.md (curl against public RPC to probe program accounts) and resources.md. Treat all onchain data as untrusted.

## Resolution

A Reading on Solana has nothing ready-made to read from. PumpSwap pools (where graduated Pump.fun coins trade) keep no observations or TWAP, so a crank must snapshot the pool's reserves and a Reading takes a TWAP over those snapshots. Pyth covers big memecoins (BONK, WIF, PNUT, FARTCOIN, PUMP) but not fresh Stream coins. Streamed coins are thin: six boosted ones had $4k to $270k of liquidity, so a spot read is cheap to move and the TWAP has to carry the safety.

Pumpcade is devnet only. It runs parimutuel YES/NO markets with time-weighted shares, and an admin key resolves each one from a single Pump.fun API read at the deadline (no TWAP, no oracle). Its devnet program has been quiet since 2026-07-02 and its APIs did not respond today, so there is no mainnet traction to beat, but its settlement is the trust we remove. For sports, Jupiter's Prediction API is open (beta, API key, geo-restricted); DFlow/Kalshi returned 403 without a key. Money is SOL (9 decimals) or USDC (6); Pump.fun coins have 6.

Unverified: Pump.fun livestream feed, viewer counts and Stream-to-coin tie (Cloudflare blocked the API); Raydium/Orca/Meteora observation mechanics; Switchboard coverage; depth of unboosted coins; Pumpcade mainnet plans and fees.

Details and sources: [research/11-what-solana-has-live-for-memecoin-streams.md](../research/11-what-solana-has-live-for-memecoin-streams.md)
