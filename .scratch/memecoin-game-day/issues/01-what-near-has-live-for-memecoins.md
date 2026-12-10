# What NEAR has live for memecoins

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

What memecoin infrastructure is live on NEAR mainnet today, and which parts could a Stream market settle from or plug into?

Cover:
- **Launchpads**: memecoin launchpads on NEAR (Meme Cooking and anything else live). Bonding curve, graduation, volume, and whether any has built-in livestreams or chat.
- **Pools and prices**: the DEXes holding memecoin liquidity (Ref/Rhea and others). Do their pools expose onchain price history or observations a TWAP **Reading** could use, or is there an oracle (Pyth, NEAR's price oracle, others) that covers memecoins? Give the update frequency and the shortest lookback that's usable. Give typical memecoin pool depth and daily volume.
- **Prediction markets on NEAR**: any live today, with their mechanism, settlement source and whether they're open to integrate.
- **Money**: the stake tokens a Trader would actually hold (NEAR, USDC on NEAR, others) and their decimals.
- **NEAR Intents**: what it can do today for a memecoin Trader (swaps, cross-chain), and whether it's relevant to placing or settling a market.

End with what a Reading on NEAR would read from, and the gaps.

## Resolution

NEAR has a launchpad and many memecoins, but nothing a fast Stream market could settle from today. The one live launchpad is Meme.Cooking (fixed-price auction, no bonding curve, graduates to a Rhea/Ref pool at 4,000 NEAR deposited; no livestream or chat found). Memecoin liquidity sits in Rhea concentrated-liquidity pools at the 1% fee tier: across 86 wNEAR-quoted pools, 24h volume totals about 47k wNEAR (about $157k), mostly from PEARL and IMEME, and most pools trade under 25 wNEAR a day. Rhea's pool contracts expose only the current price point and cumulative volume, no observations or TWAP (found by probing contract methods, not source). Pyth on NEAR is unsupported by Pyth and its NEAR feed was last published 2026-08-25. Rhea's aggregate oracle, Outlayer and Burrow's oracle cover majors, not memecoins; Atlas covers memecoins but lists no NEAR delivery. The April 2026 Rhea Lend exploit (about $18.4M, fake-token pools fed to the oracle) is the failure a Reading must avoid. No live prediction market on NEAR was found (NearMarket was a hackathon prototype).

Money: NEAR (24 decimals, $3.33), native USDC (6) and USDT (6) are the stake tokens; memecoins mix 18 and 24 decimals. NEAR Intents is live and large (231 assets, about 40 chains, 1Click Swap API) and lists Solana and Base memecoins, so it fits placing a bet from other chains, but it has no price history and is not a settlement source. A NEAR Reading would have to read a Rhea pool's spot point recorded by our own keeper, which is shallow and cheap to move for memecoins; the Base Readings contracts do not port directly.

Unverified: Meme.Cooking auction duration, fees, volumes and any livestream or chat; Rhea DCL source (only method probing); Atlas, Pyth Pro or other feeds delivered to NEAR; SHITZU's true 24h volume (sources conflict); that no other NEAR launchpad or prediction market exists (search only).

Details and sources: [research/01-what-near-has-live-for-memecoins.md](../research/01-what-near-has-live-for-memecoins.md)
