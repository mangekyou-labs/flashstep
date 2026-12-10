# The pm-AMM and LP economics

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

What does the dynamic pm-AMM (Moallemi and Robinson, Paradigm, 2024) actually specify, and what would it cost to run on Stream markets? Gather from primary sources: the static and dynamic invariants; how price, trade size and the shrinking liquidity L(t) are computed; the expected loss to informed traders (LVR) per unit time and how it depends on volatility and time left; what happens to the liquidity released as L shrinks; and how fees must be sized to cover that loss. Then apply it to our case. Our outcome is a memecoin price measured by a Reading, with high volatility and 1 to 120 minute lives, and volatility would have to be estimated from crank Samples. Say what fee rate breaks even for Liquidity providers on Up or down and on Above a market cap, given volatilities seen on thin Pump.fun coins.

Also survey shipped LP designs for prediction and binary markets: Polymarket liquidity rewards, Azuro's shared liquidity tree, Overtime/Thales AMM LP vaults, Drift BET, Hedgehog, Limitless, and any live Solana pm-AMM implementation. Cover how they spread one pool across many markets, how LPs are paid (fees, incentives, first-loss tranches), and how they limit exposure per market. Finally: can the pm-AMM maths (normal CDF and PDF in fixed point) run inside a Solana instruction's compute budget, and is there an existing Rust crate?

## Solana skills

solana-dev: programs/design-patterns.md (compute units for fixed-point maths, one vault across many markets), security.md (rounding direction in AMM maths).

## Resolution

The dynamic pm-AMM has no volatility input: L_t = L_0 sqrt(T - t), expected LP loss is V_0 / 2 over the life before fees (reproduced by simulation at 0.49 to 0.50, same at 2% and 5% volatility per sqrt minute). Arbitrage-only fees cannot make Liquidity providers positive; retail turnover must pay. Break-even retail notional per V_0 is about 17 to 18x at a 2% fee, about 5x at 5%, about 2.5x at 8%, for Up or down and Above a market cap alike. A volatility underestimate of 50% nearly doubles the loss. Shipped designs (Polymarket, Limitless) pay short markets by incentive or rebate, not curve fees; Azuro and Overtime share one pool with per-market reserved liquidity. A devnet Solana pm-AMM and a Q64.64 normal CDF crate exist (about 1,470 CU per CDF).

Facts behind this: [research/16-the-pm-amm-and-lp-economics.md](../research/16-the-pm-amm-and-lp-economics.md).
