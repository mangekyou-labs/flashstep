# Pump.fun graduation, supply and fees

Researched 2026-11-19 for [How a Reading works on Solana](../issues/10-how-a-reading-works-on-solana.md). Labels: **[P]** primary, **[I]** inferred. Sources are raw files from github.com/pump-fun/pump-public-docs (main) plus mainnet RPC reads. Nothing was signed or sent.

## Bonding curve account

- Fields per the live `idl/pump.json`: `virtual_token_reserves`, `virtual_quote_reserves` (was `virtual_sol_reserves`), `real_token_reserves`, `real_quote_reserves`, `token_total_supply`, `complete`, `creator`, `is_mayhem_mode`, `is_cashback_coin`, `quote_mint`, `creator_fee_bps`, `is_holder_reward`, `creator_fee`, `protocol_fees`, `depth`, `initial_virtual_quote_reserves`, `post_complete_base_out`, `post_complete_quote_in`. The README lags the IDL: parse by the IDL. [P]
- Constant product on virtual reserves. Spot price = virtual quote / virtual token [I]. Market cap = virtual quote × supply / virtual token [P, docs/FEE_PROGRAM_README.md].
- `complete` turns true at the end of the buy that empties `real_token_reserves`. [P]

## Graduation

- `migrate(user, mint)` is a separate, permissionless, idempotent instruction that needs `complete == true`. LP tokens are burnt. A `migrate_v2` also exists. [P, PUMP_PROGRAM_README.md, SYNTHETIC_MIGRATION.md]
- Between the completing buy and `migrate`, curve buys and sells fail with `BondingCurveComplete`: the coin trades nowhere. How long that gap lasts in practice was not measured. [P; length unverified]
- The completing buy prices its excess on the reserves migration will deposit, and `migrate_v2` opens the pool at that price, so price carries across. Mayhem coins and older buy instructions don't get this synthetic migration. [P, SYNTHETIC_MIGRATION.md]

## Mint

- Docs say nothing about mint or freeze authority. Two recent mainnet mints (`F8bern…pump`, `4usnWr…pump`) are Token-2022 with mint, freeze and update authority all null, and supply 2,000,000,000 at 6 decimals, not the README's 1B. Read supply per mint. [P, RPC]

## Fees

Current market-cap tier table (Sept 2025 FEE_PROGRAM_README, may change; read the fee config onchain before relying on it): [P]

| Venue | Creator | Protocol | LP | Total |
|---|---|---|---|---|
| Bonding curve | 0.30% | 0.95% | 0 | 1.25% |
| PumpSwap, 0-420 SOL mcap | 0.30% | 0.93% | 0.02% | 1.25% |
| PumpSwap, 420-1470 SOL | 0.95% | 0.05% | 0.20% | 1.20% |
| PumpSwap, 1470-2460 SOL | 0.90% | 0.05% | 0.20% | 1.15% |
| PumpSwap, higher tiers | steps down | 0.05% | 0.20% | 0.30% at 98,240+ SOL |

Round trip: about 2.5% on the curve, about 2.4% on PumpSwap at 420-1470 SOL. [I] The creator fee applies only to canonical pools (created by `migrate`). [P]

## Last-trade time

Neither `Pool` nor `BondingCurve` records a last-trade slot or timestamp. Trade times exist only in `TradeEvent`/`BuyEvent`/`SellEvent` logs and block times. [P, IDLs]
