# How a Reading works on Solana

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 11, 12
Assignee: MrSufferer

## Question

The Base Readings relied on Uniswap-style TWAP observations. Where does a Reading of a memecoin's price or market cap come from on Solana: an oracle (Pyth, Switchboard or others, if they cover these coins), a pool's own observations where the AMM keeps them, snapshots taken by a crank or by Trader actions, or something [What Solana has live for memecoin Streams](11-what-solana-has-live-for-memecoin-streams.md) turns up? How is it pinned to a slot, how does it handle a coin that graduates from the Pump.fun bonding curve to a pool mid-market, and what can a Trader or Streamer do to move it?

## Solana skills

solana-dev: programs/design-patterns.md (cranks, snapshot accounts), security.md (oracle and account validation: owner, discriminator, staleness), surfpool/cheatcodes.md (oracle scenarios and time travel to test a manipulated Reading).

## Resolution

Resolved 2026-11-19 by grilling. Nothing onchain keeps a memecoin's price history, so the market keeps its own **Samples** and a Reading is their median ([ADR 0005](../../../docs/adr/0005-crank-recorded-samples-and-a-median-reading.md)).

- **Source.** A Sample reads the coin's own venue at one slot: the Pump.fun bonding curve while it is not `complete`, then only the **canonical** PumpSwap pool (the one `migrate` creates, derived from the mint). Side pools on any DEX never count. No Pyth or Switchboard for the coin itself.
- **Who records.** Only our crank keys may write Samples. The crank reads the pool onchain and cannot invent a price; it only picks when. This rules out the atomic Jito bundle "buy, record, sell" that a permissionless sample would allow for the price of fees. Settlement stays permissionless, so the crank can stall a market (refund), never decide one.
- **Pinning.** A Reading is pinned to a time (`Clock.unix_timestamp`), matching the countdown Traders see. Each Sample stores its slot and timestamp. The Reading is the **median** of the Samples in `[T − 30s, T]`; the crank samples every slot (~75) only during those lookbacks.
- **Refund on thin data.** Fewer than a minimum count (about 20 of ~75), or no Sample in any 5-second slice of the lookback, refunds every stake. Coverage limits a faulty or compromised crank to choosing within slices; Sample slots are onchain, so skipping is auditable. The residual bias is disclosed in the spec.
- **Unit and market cap.** Readings are in SOL (the venues' quote). USD Templates convert with a Pyth SOL/USD price the crank posts at the same pinned time. Market cap = Reading × the mint's supply read per mint (recent mints are 2B, not 1B); a coin whose mint authority isn't revoked gets no market-cap Template. The Base `MarketCapReader` eligible-supply logic does not port.
- **Graduation.** A market keeps going across graduation: Samples come from whichever venue is live, slots in the curve-complete gap (no trading anywhere until someone calls `migrate`) record nothing, and the thin-data rule covers a gap inside a lookback. Price carries across under `migrate_v2`; mayhem coins and coins on older buy paths don't get that match, so they get no Stream markets. Coins still on the curve may have Stream markets.
- **What a Trader or Streamer can do.** To move a Reading they must push the price and hold it for over half the lookback (~15s), exposed to arbitrage and ~2.4% round-trip fees. Anyone who does that, including a Streamer holding a big bag, has moved the real market, and the Reading reflects it. The defence is a stake cap well under that cost, set in [The Stream market Templates](05-the-stream-market-templates.md), not manipulation detection.

Properties to re-prove in Rust (replacing the dropped Uniswap `observe()` ones): Readings are write-once; only crank keys write Samples; a Reading is the median of in-lookback Samples; thin or uncovered lookbacks refund; only canonical venues are read.

Facts behind this: [research/10-pump-graduation-and-fees.md](../research/10-pump-graduation-and-fees.md), [research/11](../research/11-what-solana-has-live-for-memecoin-streams.md).
