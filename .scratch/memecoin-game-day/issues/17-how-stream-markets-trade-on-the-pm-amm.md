# How Stream markets trade on the pm-AMM

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 16, 23, 25
Assignee: MrSufferer

## Question

Given [ADR 0006](../../../docs/adr/0006-stream-markets-trade-on-a-dynamic-pm-amm.md), how does a Stream market trade from open to settlement? Cover the following:

- When trading opens and closes relative to the start and end Readings' lookbacks. Up or down can't trade into its start Reading; nothing trades during a lookback.
- The opening price for each Template (50¢ for Up or down; for Above a market cap, from the threshold's distance and an estimated volatility).
- The fee per trade and whether it moves with volatility and time left.
- How the Liquidity cap is sized from the manipulation-cost rule in [The Stream market Templates](05-the-stream-market-templates.md), and whether Up or down still clears the $5 floor.
- Slippage limits and MEV protection on a trade.
- What a Tie, thin data or Expired market pays: each Trader's cost basis back, or a fixed price per share, and who absorbs the difference.
- Whether Up or down survives at all once fees cover the loss to Liquidity providers.

Answer each point twice. Phase 1 is what Predict allows as it is, without changing its code: `end_ts`, the seed price, its fixed 2% fee and `resolve_market` taking only a winning side, which may leave no refund path. Phase 2 is what our fork changes. See [Use Predict or build our own pm-AMM](25-use-predict-or-build-our-own-pm-amm.md).

Supersedes the Pot, the exit fee and the opening-empty rule in ticket 05.

## Solana skills

solana-dev: programs/design-patterns.md (market and position accounts under an AMM, write-lock contention on a hot market), security.md (rounding, slippage, refund paths), transactions-v1.md (priority fees, simulation before signing).

## Resolution

Resolved 2026-12-05 by grilling. Each point below gives Phase 1 (Predict as it is, devnet) and Phase 2 (our fork). Predict facts were read from `sparkfun-labs/pm-amm` (`anchor/programs/pm_amm/src/`) on 2026-12-05.

**Trading window.** Trading runs only *between* the two lookbacks. That window is now the **Window**, and its end is the **Cutoff**.
- Up or down opens at 50¢ once the start Reading's 30s lookback closes, and trades until the end Reading's lookback opens. Before that the market shows "Opens in …". The 1-minute Window is dropped (it would leave 30s of trading), so the Windows are **5 and 15 minutes**.
- Above a market cap opens after its opening Reading (which fixes the threshold and the Liquidity cap) and trades until the end lookback opens.
- The Cutoff is always the opening of the end lookback. The Streamer can no longer bring it forward.
- *Phase 1:* `end_ts` = Cutoff. Swaps revert from `end_ts` (`swap.rs:143-148`), and there is no earlier stop or pause. Predict requires `end_ts ≥ now + 300s` (`initialize_market.rs:108-124`), so the crank creates an Up or down market before its start Reading and **deposits the seed only when the start lookback closes**. With `l_zero = 0`, swaps fail until then. Deposits are permissionless, so a stranger could seed early and trade against their own money. The spec discloses this.
- *Phase 2:* the fork takes an explicit open time and Cutoff.

**Opening price.**
- Up or down: 50¢.
- Above a market cap: the crank computes the seed off-chain as Φ(ln(cap_now / threshold) / (σ√time_left)), with σ the coin's realised volatility over the last hour of its own pool's trades. A menu threshold whose seed falls outside **10¢–90¢** isn't offered. A wrong σ costs only Liquidity providers, so it is not proved onchain.
- *Phase 1:* passed as `initial_price_bps` (100–9900 allowed). *Phase 2:* the same parameter.

**Fee.**
- *Phase 1:* Predict's constant 2% (`SWAP_FEE_BPS = 200`) on the USDC leg, half to Predict's DAO and half paid per swap to the creator, which is our crank's wallet (mock USDC).
- *Phase 2:* a **flat fee set per market, 5% default** for both Templates, with no change for time left or volatility. The dynamic pm-AMM already spreads loss to arbitrage evenly over time. Research 16 puts break-even at about 5× pool turnover at 5%, against about 17× at 2%. The default gets tuned once volume is measured. How the fee is split is for [The LP vault](18-the-lp-vault.md).

**Liquidity cap.**
- The cap applies to the market's **seed liquidity: V₀ ≤ 1.2% × Q × d** (Q and d as in ticket 05). Against an AMM, everything a manipulator can win comes out of the pool, and Liquidity providers' worst loss is about V₀.
- The $5 floor is replaced by a depth rule: a $5 trade must move the price ≤10¢ until 90% of the Window has passed. That makes the **minimum V₀ $50** for both Templates:

  | V₀ | $5 buy at 50¢, open / halfway / 10% left |
  |---|---|
  | $25 | 6¢ / 8¢ / 16¢ |
  | $50 | 3¢ / 4¢ / 9¢ |
  | $100 | 1.5¢ / 2¢ / 5¢ |

- *Phase 1:* the crank seeds V₀ at or below the cap. Predict has no cap and deposits are open (`deposit_liquidity.rs`), so the screen calls the cap advisory until Phase 2. *Phase 2:* the fork enforces it.

**Slippage and MEV, both phases.**
- The client simulates the exact transaction and sets `min_output` = simulated output × (1 − tolerance). The tolerance defaults to **2%** and the Trader can change it.
- Predict already enforces `min_output` (`swap.rs:171`). Its SDK's `estimateSwapOutput` is a float that leaves out the fee, so it is used for display only.
- Transactions go through a trusted SWQoS RPC with `jitodontfront`.
- Every Predict swap writes one global DAO fee account, so all of Predict's markets serialize. That is acceptable for the demo, and the fork drops it.

**Tie, thin data and Expired → Split.**
- An AMM has no stake to hand back, and shares are fungible, so cost basis can't be tracked. These outcomes become a **Split**: every YES and NO share redeems for **50¢**, the same rule as Jupiter's `Split`. Holders take the gap from what they paid. Liquidity providers get 50¢ on any shares the pool holds. **Unmatched** has no meaning on an AMM and retires.
- *Phase 1:* `resolve_market` accepts only YES or NO and is final (`resolve_market.rs:26`). In a Split case the crank resolves **No**, then sends each YES holder 50¢ per share from our mock-USDC wallet, based on a snapshot. The screen shows "Split (topped up by our crank)". NO holders are overpaid by 50¢, which is free on devnet. Expired can only mean the crank is down, and then holders have only `redeem_pair` (1 YES + 1 NO → $1). Anyone holding just one side is stuck. Disclosed.
- *Phase 2:* the fork adds a Split outcome. Anyone may call it after the thin-data check, or 24 hours after the end Reading (Expired).

**Does Up or down survive? Yes, gated.**
- At d = 5%, a $50 pool needs Q ≈ **$83k**. A coin on the Pump curve never reaches that (about 115 SOL of virtual quote at most), so in practice only graduated coins with roughly $170k of PumpSwap TVL qualify. Most streamed coins are smaller.
- Above a market cap qualifies far more easily (Q ≈ $8k at +50%, ≈ $4k at 2×), so it is the **everyday Template**. Up or down is kept in both phases, offered only where the rule allows.
- The fee side is fine: a $50 pool loses about $25, so at 5% a market needs about $250 of trading to break even.
- The Phase 1 demo seeds $50 on a coin we choose.

Properties to re-prove in Rust (Phase 2), replacing ticket 05's Pot ones:
- no swap before the open or after the Cutoff;
- seed V₀ ≤ the Liquidity cap;
- `min_output` is enforced net of the fee;
- a Split pays exactly 50¢ per share;
- payouts never exceed the vault.
