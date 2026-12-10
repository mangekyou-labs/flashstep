# Stream market Readings are the median of crank-recorded Samples

On Solana no memecoin venue keeps price history (Pump.fun's bonding curve and PumpSwap have no observations or TWAP), so a Stream market records its own Samples of the coin's canonical venue and takes a Reading as their median over a 30-second lookback. Only our crank keys may write Samples. The obvious alternative, a permissionless "anyone may record a sample", lets an attacker land buy, record and sell atomically in one Jito bundle for the price of fees, which breaks the rule that no Trader or Streamer can cheaply move a Reading. The crank reads prices onchain and cannot invent one; settlement stays permissionless, and too few Samples, or a gap in coverage, refunds every stake. So the crank can stall a market but never decide it.

## Considered Options

- Permissionless Samples, first per slot wins: an attacker buys the first spot in each slot, paying fees only.
- Pyth or Switchboard: no feeds for freshly launched Stream coins.
- Geometric TWAP, as on Base: nothing gains from it once samples are discrete; a median ignores single-slot spikes.
