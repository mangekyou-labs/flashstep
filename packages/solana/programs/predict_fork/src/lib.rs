// Anchor's #[program] macro and the generated LUT code trigger these lints.
#![allow(unexpected_cfgs)]
#![allow(
    clippy::diverging_sub_expression,
    clippy::too_many_arguments,
    clippy::assign_op_pattern,
    clippy::manual_range_contains,
    clippy::excessive_precision,
    clippy::unreadable_literal,
    clippy::large_const_arrays,
    clippy::wrong_self_convention
)]

//! # Predict fork: a pm-AMM that settles from the Readings program
//!
//! A fork of Predict (`sparkfun-labs/pm-amm`, MIT, commit d5b407b) for Stream markets.
//! The pm-AMM maths, accrual and LP residuals are Predict's. What changed:
//!
//! - an explicit open time and Cutoff: no deposit or swap before `open_ts`, none from the
//!   Cutoff on;
//! - nobody reports a result: `settle` reads the Readings program's two Readings and derives
//!   YES, NO or Split (a Tie or a thin Reading at either end); there is no `resolve` or
//!   `report` path, and `market.authority` holds no power over the outcome;
//! - `split` lets anyone end a market 24 hours after the end Reading (Expired);
//! - a flat fee set per market (5% default) held in the market's own fee vault; Predict's
//!   global DAO fee account is gone;
//! - dropped: group markets, commitment vaults and bet vaults (each depends on an authority
//!   resolving), and Metaplex token metadata.
//!
//! Based on the pm-AMM paper by Moallemi & Robinson (Paradigm, Nov 2024).

pub mod accrual;
pub mod errors;
pub mod instructions;
pub mod lut;
pub mod pm_math;
pub mod settlement;
pub mod state;

use anchor_lang::prelude::*;

pub use instructions::*;
pub use state::*;

declare_id!("NAPdmzere4epmLakZ3YvRtxwpPdGdfvnxxEEJxpbaBs");

#[program]
pub mod predict_fork {
    use super::*;

    /// Create a market with an explicit open time and Cutoff, its two Readings' pinned times
    /// and a flat fee.
    pub fn initialize_market(
        ctx: Context<InitializeMarket>,
        market_id: u64,
        name: String,
        terms: MarketTerms,
    ) -> Result<()> {
        instructions::initialize_market::handler(ctx, market_id, name, terms)
    }

    /// Deposit USDC as liquidity. First deposit bootstraps L_0 at the seed price. Only from
    /// `open_ts`, so a stranger can't seed early.
    pub fn deposit_liquidity(ctx: Context<DepositLiquidity>, amount: u64) -> Result<()> {
        instructions::deposit_liquidity::handler(ctx, amount)
    }

    /// Swap between USDC, YES, and NO (6 directions) between `open_ts` and the Cutoff.
    /// `min_output` is enforced net of the fee.
    pub fn swap(
        ctx: Context<Swap>,
        direction: SwapDirection,
        amount_in: u64,
        min_output: u64,
    ) -> Result<()> {
        instructions::swap::handler(ctx, direction, amount_in, min_output)
    }

    /// Withdraw LP shares: auto-claims pending residuals, then mints proportional YES+NO.
    pub fn withdraw_liquidity(ctx: Context<WithdrawLiquidity>, shares_to_burn: u128) -> Result<()> {
        instructions::withdraw_liquidity::handler(ctx, shares_to_burn)
    }

    /// Permissionless dC_t accrual.
    pub fn accrue(ctx: Context<Accrue>) -> Result<()> {
        instructions::accrue::handler(ctx)
    }

    /// Claim pending YES+NO residuals accrued to an LP position. Allowed at any time.
    pub fn claim_lp_residuals(ctx: Context<ClaimLpResiduals>) -> Result<()> {
        instructions::claim_lp_residuals::handler(ctx)
    }

    /// Burn 1 YES + 1 NO to receive 1 USDC. Always valid, pre- or post-settlement.
    pub fn redeem_pair(ctx: Context<RedeemPair>, amount: u64) -> Result<()> {
        instructions::redeem_pair::handler(ctx, amount)
    }

    /// View-only: the optimal L_0 for a given USDC budget.
    pub fn suggest_l_zero(
        ctx: Context<SuggestLZero>,
        budget_usdc: u64,
        sigma_bps: u64,
    ) -> Result<()> {
        instructions::suggest_l_zero::handler(ctx, budget_usdc, sigma_bps)
    }

    /// Settle from the Readings program's two Readings. Permissionless, from the end
    /// Reading's pinned time. YES, NO, or Split on a Tie or a thin Reading.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        instructions::settle::handler(ctx)
    }

    /// Expired: 24 hours after the end Reading with no settlement, anyone may end the market
    /// as a Split.
    pub fn split(ctx: Context<CallSplit>) -> Result<()> {
        instructions::split::handler(ctx)
    }

    /// Burn all the holder's tokens and pay the Outcome (50 cents a share on a Split).
    pub fn claim_winnings(ctx: Context<ClaimWinnings>, amount: u64) -> Result<()> {
        instructions::claim_winnings::handler(ctx, amount)
    }

    /// Pay a settled market's fees to its `fee_recipient`. Permissionless.
    pub fn sweep_fees(ctx: Context<SweepFees>) -> Result<()> {
        instructions::sweep_fees::handler(ctx)
    }
}
