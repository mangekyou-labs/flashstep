# The pm-AMM and LP economics

Research for ticket 16. Date: 2026-11-20. Labels: sourced (read at the owner's page), sourced (via search), inferred (my derivation or simulation), probed (live curl).

## Summary

- The dynamic pm-AMM has no volatility parameter. Its liquidity scale shrinks as L_t = L_0 sqrt(T - t), and the paper proves a uniform loss rate of LVR_t = V_t / (2(T - t)). Expected loss over the market's life is exactly half the starting pool value (V_0 / 2) before fees, whatever the volatility. (sourced; simulation reproduces -0.49 to -0.50 V_0, inferred)
- Half of V_0 is a very large cost for 1 to 120 minute markets. Fees only paid by arbitrage flow can shrink it but never make it positive. LPs are paid by retail flow. Break-even is therefore a retail turnover multiple: retail notional per V_0 over the life must be at least loss(f) / f. At a 2% fee that is about 17 to 18 times V_0; at 5% about 5 times; at 8% about 2.5 times. (inferred, simulation)
- Volatility matters through the starting price on Above a market cap, and through how wrong our volatility estimate from Samples is. A 50% volatility underestimate (k = 1.5) nearly doubles the loss to about 0.9 V_0. Arbitrage latency and jumps matter too. (inferred)
- Shipped designs mostly avoid a pm-AMM-like subsidy: Polymarket and Limitless pay a fixed daily reward pool to resting orders; Azuro and Overtime share one pool across many markets with per-market reserved liquidity; Drift BET uses an order book with market makers. A live Solana pm-AMM exists on devnet (open source fork, not audited). (sourced / sourced (via search))
- Compute fits easily. A Q64.64 normal CDF costs about 1,470 CU and a PDF about 750 CU in the `optfix` crate; a lookup-table Newton solver (the pm-amm repo) avoids CDF inverse cost. A swap should land in the low tens of thousands of CU. (sourced (via search); the swap total is inferred)

## 1. What the paper specifies (sourced: paradigm.xyz/2024/11/pm-amm)

Notation: Phi standard normal CDF, phi PDF, L liquidity scale, x and y outcome-token reserves, T expiry. Score dynamics dZ_t = sigma dB_t, outcome pays if Z_T >= 0.

- Fair price: P_t = Phi(Z_t / (sigma sqrt(T - t))). dP_t = phi(Phi^-1(P_t)) / sqrt(T - t) dB_t. The paper notes price dynamics do not depend on sigma.
- Static invariant: (y - x) Phi((y - x)/L) + L phi((y - x)/L) - y = 0.
- Dynamic invariant: (y - x) Phi((y - x)/(L sqrt(T - t))) + L sqrt(T - t) phi((y - x)/(L sqrt(T - t))) - y = 0, so L_t = L_0 sqrt(T - t).
- Pool value at price P: V(P) = L phi(Phi^-1(P)). With u = Phi^-1(P): x*(P) = L (uP + phi(u) - u), y*(P) = L (uP + phi(u)), y - x = L u.
- Static LVR rate: V_t / (2(T - t)). Expected pool value falls as V_0 sqrt((T - t)/T).
- Dynamic: the pool releases value dC_t = -(L_dot / L) V dt. Expected pool value falls linearly, V_t = V_0 (T - t)/T. Expected LVR rate is constant, V_0 / (2T). Expected LP wealth at T is W_0 - V_0 / 2: half is lost, with no fees.
- The paper gives no fee-sizing rule and no discrete-time analysis. It says only that non-arbitrage flow (and so fees) may rise over time and that LPs can set liquidity from expected fees. It points to the LVR paper (Milionis et al., arXiv 2208.06046) for the framework.
- What happens to the released liquidity: L shrinks, so reserves scale down and tokens leave the pool to LPs (the dC_t term). The live implementation in section 6 pays these out as YES and NO tokens through per-share accumulators; a holder redeems 1 YES + 1 NO for 1 USDC. (sourced for the paper; implementation sourced via GitHub README)
- Derived (inferred): dx/dP = -L(1 - P)/phi(u), dy/dP = L P/phi(u). Notional to move price by dP is about L P (1 - P) |dP| / phi(u). A fee f gives a no-trade band: the arbitrageur stops when the pool price ratio P/(1 - P) is within a factor (1 - f) of the fair ratio.

## 2. Break-even fee arithmetic (inferred; Monte Carlo)

### Volatility assumptions

Probed GeckoTerminal 1-minute OHLCV, last 240 minutes, 2026-11-20 (4 active high-volume PumpSwap pools; 10 of 14 requests hit HTTP 429, so the sample is small and biased toward active coins):

| Pool | Liquidity | 24h volume | sd 1-min log-return | sd 5-min | kurtosis |
|---|---|---|---|---|---|
| OGTA/SOL | $34k | $3.6M | 5.2% | 9.1% | 3.6 |
| FIONA/SOL | $121k | $11.4M | 3.2% | 6.8% | 15.3 |
| LOOSY/SOL | $119k | $1.9M | 2.6% | 5.6% | 6.4 |
| CATMARIO/GMEx | $31k | $4.7M | 2.4% | 5.4% | 15.6 |

5-minute sd is 0.8 to 1.0 times the 1-minute sd x sqrt(5): near a random walk with fat tails. Scenarios: sigma_r = 2%, 5%, 10% per sqrt(minute). Reading noise (median over a 30 s lookback) shifts effective expiry about 15 s early.

### Method

Gaussian random walk of the log price with step dt; fair price from the paper's formula with sigma_u = sigma_r / k; an arbitrageur moves the pool to the fee band edge each step; the fee on arbitrage input stays in the pool. L_t = L_0 sqrt(T - t). 3,000 paths per cell. Check: f = 0, T = 10 min, 0.4 s steps gave -0.494 V_0, matching the paper's -V_0 / 2. P_0 = 0.5 for Up or down; for Above a market cap P_0 = Phi(-ln(K/S_0) / (sigma_u sqrt(T))).

### Results: expected LP loss as a fraction of V_0 (arbitrage flow only)

| Case | f=0 | 0.5% | 1% | 2% | 3% | 5% | 8% | 12% |
|---|---|---|---|---|---|---|---|---|
| Up or down, T=1 min, dt=0.4 s | 0.491 | 0.473 | 0.456 | 0.426 | 0.400 | 0.356 | 0.307 | 0.261 |
| Up or down, T=5 min, dt=0.4 s | 0.495 | 0.456 | 0.422 | 0.368 | 0.327 | 0.269 | 0.215 | 0.170 |
| Up or down, T=15 min, dt=1 s | 0.495 | 0.453 | 0.417 | 0.360 | 0.318 | 0.259 | 0.204 | 0.161 |
| Up or down, T=5, slow arb dt=5 s | 0.485 | 0.474 | 0.463 | 0.444 | 0.425 | 0.393 | 0.353 | 0.312 |
| Up or down, T=5, k=1.5 | 0.879 | 0.848 | 0.820 | 0.767 | 0.721 | 0.644 | 0.556 | 0.472 |
| Above +20%, sigma 5%, T=120, dt=5 s | 0.500 | 0.447 | 0.404 | 0.340 | 0.294 | 0.234 | 0.181 | 0.140 |
| Above +20%, sigma 2% | 0.494 | 0.443 | 0.402 | 0.339 | 0.295 | 0.235 | 0.182 | 0.141 |
| Above +50%, sigma 5% | 0.494 | 0.444 | 0.402 | 0.339 | 0.294 | 0.234 | 0.181 | 0.140 |
| Above -50%, sigma 5% | 0.503 | 0.454 | 0.412 | 0.349 | 0.304 | 0.243 | 0.188 | 0.146 |
| Above +20%, sigma 5%, k=1.5 | 0.933 | 0.865 | 0.805 | 0.707 | 0.632 | 0.523 | 0.420 | 0.334 |
| Above +20%, dt=30 s | 0.485 | 0.463 | 0.443 | 0.407 | 0.377 | 0.329 | 0.277 | 0.231 |

Arbitrage notional per V_0 for T=5 is 8.9 at f=0, falling to 2.9 at f=12%. Arbitrage fees collected per V_0 for T=5: 0, 0.039, 0.073, 0.127, 0.168, 0.226, 0.281, 0.325 (these are inside the loss above; the loss is net).

### Break-even

Retail flow is what pays. Define R as retail notional traded over the market's life divided by V_0. Break-even needs f x R = loss(f), so R*(f) = loss(f) / f.

| f | loss, UD T=5 | R* | loss, cap T=120 | R* | loss, cap k=1.5 | R* |
|---|---|---|---|---|---|---|
| 1% | 0.422 | 42 | 0.404 | 40 | 0.805 | 81 |
| 2% | 0.368 | 18.4 | 0.340 | 17 | 0.707 | 35 |
| 3% | 0.327 | 10.9 | 0.294 | 9.8 | 0.632 | 21 |
| 5% | 0.269 | 5.4 | 0.234 | 4.7 | 0.523 | 10.5 |
| 8% | 0.215 | 2.7 | 0.181 | 2.3 | 0.420 | 5.3 |
| 12% | 0.170 | 1.4 | 0.140 | 1.2 | 0.334 | 2.8 |

Inverse reading, solving f x R = loss(f) for Up or down at T=5: R=2 gives f of about 10%; R=5 about 5.4%; R=10 about 3%; R=20 about 1.8%. For Above a market cap the numbers are a little lower (R=5 about 4.7%).

### Findings (inferred)

- Under the model the loss is about 0.5 V_0 whatever sigma is (2% and 5% rows match) and wherever the threshold sits. So volatility is not a fee input; fee depends on retail turnover and estimation error.
- Volatility enters through (i) P_0 on Above a market cap (a far threshold starts near 0 or 1 where V = L phi(u) is small, so loss is small in dollars even if it is 0.5 of that pool), (ii) mismatch k between realised and assumed volatility: loss about k squared for small errors, 0.88 to 0.93 V_0 at k = 1.5, and (iii) arbitrage latency and jumps. Slower arbitrage (5 s or 30 s steps) lowers the loss slightly (0.485) because less is captured in that window.
- Fee at the level memecoin traders already pay is not enough alone: PumpSwap round trip is about 2.4% (ticket 10). A pm-AMM fee of 2% needs 17 to 18x V_0 of retail turnover inside 5 to 120 minutes. That is a design lever: size V_0 (the Liquidity cap) so expected retail turnover is at least 5 to 20 times it, or accept a 5% to 8% fee.
- Fee grows the no-trade band as f x P(1 - P); with f at 5% to 12% the band is wide relative to a 1-minute move of 2% to 5%, so arbitrage stops often and the market trades off fair value. That hurts traders more than LPs.
- Not modelled: retail flow's own price impact, fat tails beyond Gaussian (kurtosis 3.6 to 15.6), the 30 s median lag, and Pump.fun curve discontinuities. Fat tails and jumps matter. The pm-amm repo reports jump tests reduce LVR by 36% versus Gaussian, because jumps push prices to extremes where V is small (sourced, GitHub README), but this is not a general bound.

## 3. Mapping to our templates (inferred)

- Up or down (Windows 1, 5, 15 min): P_0 = 0.5, the worst case: loss 0.43 to 0.50 V_0 at 0 to 2% fee. V_0 here is the whole stake of the vault in the market, and with lives of 1 to 15 minutes retail turnover per V_0 is the binding unknown.
- Above a market cap (end time up to 2 h): fair price starts at Phi(-ln(K/S_0)/(sigma sqrt T)); thresholds -50%, -20%, +20%, +50%, 2x start between near 0 and 1 for T short. Dollar loss is 0.5 V_0 where V_0 = L_0 sqrt(T) phi(Phi^-1(P_0)), so a far-out-of-the-money start uses less pool per unit of L_0 and loses less in dollars.
- Estimating sigma from crank Samples matters for the starting price and the mismatch k; the curve itself is sigma-free. A thin lookback refunds (ticket 10), so the sigma estimate has about 75 slots per window at most. If sigma is underestimated by half, expect 0.9 V_0 loss.
- Effective expiry is about 15 s early because of the 30 s median lookback; L_t should reach zero at the Reading's pinned time, not the nominal end.

## 4. Shipped LP designs

| Design | One pool across markets | How LPs are paid | Exposure per market |
|---|---|---|---|
| Polymarket liquidity rewards (sourced: docs.polymarket.com) | None: an order book; each market has its own reward pool (`rate_per_day`, `total_rewards`) | Daily at midnight UTC, minimum payout $1. Quadratic score ((v - s)/v)^2 by distance from midpoint within max spread, sampled once a minute, share of the market's pool. Single-sided scores at 1/3 weight between 0.10 and 0.90 midpoints | Market maker's own inventory; per-market `rewardsMinSize` and `rewardsMaxSpread`. A $1M crypto program for 5-min, 15-min and 4-hour markets has ended |
| Azuro (sourced (via search): gem.azuro.org) | One shared pool per token and chain, accounted by a segment tree (LiquidityTree), O(log N) | Margin (e.g. 2.5%) built into odds; LP profit is tokens returned after resolution minus tokens seeded | Each condition draws reinforcement from the pool (example $200k of $5M) plus a Virtual Fund; new deposits carry losses of open markets, profit from markets created after; 7-day lock (older page) |
| Overtime/Thales (sourced (via search): docs.thales.io, older) | One pool per collateral per chain (USDC, ETH, THALES) in v2 | PnL of all markets in a 7-day round shared pro rata; 1% SafeBox fee; withdrawal unlocks next round, no less than 10% of deposit | Per-game risk management; I could not fetch the current figures. A DefiLlama note says the treasury became the sole sportsbook LP in July 2026 (OIP-265), so public LPs may be closed |
| Drift BET (sourced (via search)) | Shared perps stack: JIT auction, order book, then vAMM backstop | Market makers' spread; revenue pool and insurance fund | Docs say capped exposure and insurance rules isolate a single market; BET specifics not found. Docs moved to docs.velocity.exchange (redirect; fetch failed with HTTP 500) |
| Hedgehog (sourced (via search), secondary) | Said to pool Yes/No liquidity; sources disagree on whether across all markets | LP shares; HHDG holders get higher yield; one review cites 2% fees | Not documented in what I found |
| Limitless (sourced (via search): docs.limitless.exchange) | Mostly order book (Base); AMM markets exist but focus moved to order books | Per-market daily reward pool (docs example: $10 daily, 3c max spread), scored every minute, paid daily 22:30 UTC. Short crypto markets: makers get 100% of taker fees back as a daily rebate (secondary). AMM flat 0.40% fee | Minimum size per market, 5% to 95% one-sided rule (older page) |
| Live Solana pm-AMM (sourced: github.com/mattdgn/pm-amm, forks EwanSpark and MathisSpark) | One market per pool; groups of binary legs for multi-outcome; no shared vault | 2% protocol fee on USDC to YES/NO swaps split 50% DAO and 50% creator; it does NOT go to LPs. LPs get the dC_t release as YES+NO tokens. "LP-directed fees" is an open TODO | No cap in README. Devnet; MIT; admin-only resolution; no audit statement found |

Patterns relevant to us (inferred):
- Nobody shipped a pm-AMM with a fee that pays LPs for LVR at short horizons. Short-duration markets at Polymarket and Limitless are paid with incentives or maker rebates, not curve spreads.
- A shared vault with reserved per-market liquidity (Azuro reinforcement) is the closest to ADR 0006: a Liquidity cap per market out of one vault, with new deposits exposed to open markets. Overtime's 7-day rounds and 10% withdrawal floor show lock rules are standard.
- First-loss tranches were not found in any of these.

## 5. Compute and crates

- `optfix` (sourced (via search): docs.rs and github.com/joaquinbejar/optfix, MIT, last push 2026-11-13): no_std, no floats, Q64.64. Measured in LiteSVM on the SBF build (docs/benchmarks.md): NormCdf median 1,468 CU (max 1,561), NormPdf median 745 (max 775), Exp 485, Ln 572. CDF accurate to about 1.08 ulp; no inverse CDF. DivDown 546 CU, SqrtDown about 2,200 CU.
- pm-amm repo (sourced: github.com/mattdgn/pm-amm, `pm_math.rs`, `lut.rs`): I80F48 fixed point, Acklam inverse CDF with 2 Newton steps, a 2,048-point cubic Hermite lookup table (about 1e-11 error), and Newton solvers `find_x_from_y` and `find_y_from_x`. Its comments say a Phi then Phi-inverse round trip "blows CU budget", so it uses the table. I did not find a CU figure.
- Estimate (inferred): a swap needs L_eff (a sqrt, about 2,200 CU), Phi^-1 once (table or Newton), and a CDF or PDF per Newton step; 5 steps at about 2,200 CU is 11,000 CU plus account work. Well inside the 200,000 default; tight only if one transaction touches many markets. Not measured.
- Per solana-dev design-patterns (sourced: skill): keep precision with u128 or Q64.64 and avoid divisions in hot paths; use Pinocchio only if CU matters. For rounding per security.md (sourced: skill): round against the trader on every leg (round reserves and output down, required input up), and re-check the invariant after each swap. A flooring loss at the reciprocal price (see recent repo commit f1918cd, a different contract) shows the check must allow its exact loss. The mechanism for this contract is yet to be designed.
- Fixed-point caveats (inferred): at |u| beyond 8 the CDF is flat; clamp the price to [1%, 99%] or similar before Phi^-1; V = L phi(u) goes to zero at extremes so tick sizes need a floor.

## Unverified

- Drift BET exact docs (500 on docs.velocity.exchange), Hedgehog official docs, Overtime v2 LP pages (not in the fetched page; the round, 10% and 7-day facts come from older Thales docs), Azuro per-condition limits (the tree page did not cover them), Limitless AMM LP docs, and current Azuro lock period.
- Volatility sample is four pools, GeckoTerminal 1-minute candles, biased to active coins; 10 of 14 requests were rate limited. No data for Samples at crank cadence.
- Simulation is Gaussian with fixed-step arbitrage; fat tails and Reading median lag are not modelled. Retail turnover R is not measured for our market; it is the decisive parameter.
- The pm-amm repo is a fork with unaudited code; "100% fidelity" is its claim. The CU cost of its swap is unmeasured; my 11,000 CU is an estimate.
- LVR follow-up with fees (arXiv 2305.14604) cited from memory, not fetched.
- `optfix` precision and CU are as the repo reports; I did not run the benchmarks.

## Sources

- Paradigm, pm-AMM: https://www.paradigm.xyz/2024/11/pm-amm
- Polymarket liquidity rewards: https://docs.polymarket.com/market-makers/liquidity-rewards
- Azuro LiquidityTree: https://gem.azuro.org/knowledge-hub/how-azuro-works/liquidity-tree
- Azuro LP page: https://gem.azuro.org/knowledge-hub/how-azuro-works/protocol-actors/liquidity-providers
- Thales sports LP: https://docs.thales.io/thales-sports-markets/sports-markets-liquidity-providing
- Overtime docs: https://docs.overtime.io
- Limitless LP rewards: https://docs.limitless.exchange/user-guide/lp-rewards
- Drift docs: https://docs.drift.trade/about-v2/understanding-drift
- pm-amm on Solana: https://github.com/mattdgn/pm-amm (forks: EwanSpark/pm-amm, MathisSpark/pm-amm)
- optfix: https://github.com/joaquinbejar/optfix and https://docs.rs/optfix/latest/optfix/
- GeckoTerminal OHLCV (probed 2026-11-20): https://api.geckoterminal.com
