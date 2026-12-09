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
pub mod lp_core;
pub mod lut;
pub mod pm_math;
pub mod settlement;
pub mod vault;
pub mod vault_math;
pub mod state;
pub mod streamer;

use anchor_lang::prelude::*;

pub use instructions::*;
pub use state::*;
pub use streamer::{Menu, RentPool, Streamer};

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

    // ----- LP vault -----

    /// Create the vault, its share mint and escrows. First caller wins: run it atomically
    /// with the deploy. `authority` is the Squads 2-of-3.
    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        authority: Pubkey,
        opener: Pubkey,
        product_recipient: Pubkey,
        tvl_cap: u64,
        first_epoch_end_ts: i64,
    ) -> Result<()> {
        instructions::vault_admin::initialize_vault(
            ctx, authority, opener, product_recipient, tvl_cap, first_epoch_end_ts,
        )
    }

    /// Authority only: TVL cap, allowlist switch, opener, product recipient.
    pub fn set_vault_config(ctx: Context<VaultAdmin>, update: VaultConfigUpdate) -> Result<()> {
        instructions::vault_admin::set_vault_config(ctx, update)
    }

    /// Authority only: add a key to the deposit allowlist.
    pub fn allow_depositor(ctx: Context<AllowDepositor>, key: Pubkey) -> Result<()> {
        instructions::vault_admin::allow_depositor(ctx, key)
    }

    /// Authority only: remove a key from the deposit allowlist.
    pub fn disallow_depositor(ctx: Context<DisallowDepositor>, key: Pubkey) -> Result<()> {
        instructions::vault_admin::disallow_depositor(ctx, key)
    }

    /// Queue a USDC deposit for the next roll. Only allowlisted keys while the list is on.
    pub fn request_deposit(ctx: Context<RequestDeposit>, amount: u64) -> Result<()> {
        instructions::vault_queue::request_deposit(ctx, amount)
    }

    pub fn cancel_deposit(ctx: Context<CancelDeposit>) -> Result<()> {
        instructions::vault_queue::cancel_deposit(ctx)
    }

    /// Queue shares for withdrawal at the next roll.
    pub fn request_withdrawal(ctx: Context<RequestWithdrawal>, shares: u64) -> Result<()> {
        instructions::vault_queue::request_withdrawal(ctx, shares)
    }

    pub fn cancel_withdrawal(ctx: Context<CancelWithdrawal>) -> Result<()> {
        instructions::vault_queue::cancel_withdrawal(ctx)
    }

    /// Permissionless. After the game day, with no market open: run a batch of the queue
    /// at plain-USDC NAV (the only place shares move) and, with `finish`, start the next
    /// game day.
    pub fn roll_epoch<'info>(
        ctx: Context<'info, RollEpoch<'info>>,
        n_deposits: u8,
        finish: bool,
    ) -> Result<()> {
        instructions::vault_epoch::roll_epoch(ctx, n_deposits, finish)
    }

    /// Opener only: seed a market with V0 = min(Liquidity cap, 2% of epoch NAV, headroom).
    pub fn seed_market(
        ctx: Context<SeedMarket>,
        coin: Pubkey,
        liquidity_cap: u64,
        streamer: Pubkey,
    ) -> Result<()> {
        instructions::vault_market::seed_market(ctx, coin, liquidity_cap, streamer)
    }

    /// Permissionless: merge the vault's released YES+NO pairs back to idle USDC.
    pub fn harvest(ctx: Context<VaultPosition>) -> Result<()> {
        instructions::vault_market::harvest(ctx)
    }

    /// Permissionless, once the market has settled: redeem the vault's whole position.
    pub fn settle_position(ctx: Context<VaultPosition>) -> Result<()> {
        instructions::vault_market::settle_position(ctx)
    }

    /// Pay a vault-seeded market's fees 80% vault / 10% Streamer / 10% product.
    pub fn sweep_fees_split(ctx: Context<SweepFeesSplit>) -> Result<()> {
        instructions::vault_market::sweep_fees_split(ctx)
    }

    // ----- Streamer-signed markets -----

    /// Create the rent pool the product funds with plain transfers.
    pub fn init_rent_pool(ctx: Context<InitRentPool>) -> Result<()> {
        instructions::streamer_admin::init_rent_pool(ctx)
    }

    /// Registry authority only: link a wallet to a Stream and mint, set `verified`.
    pub fn set_streamer(
        ctx: Context<SetStreamer>,
        wallet: Pubkey,
        stream_id: [u8; 32],
        mint: Pubkey,
        verified: bool,
        quote_usdc: u64,
    ) -> Result<()> {
        instructions::streamer_admin::set_streamer(ctx, wallet, stream_id, mint, verified, quote_usdc)
    }

    /// Registry authority or the vault's opener: refresh the quote reserve Q.
    pub fn set_streamer_quote(ctx: Context<SetStreamerQuote>, quote_usdc: u64) -> Result<()> {
        instructions::streamer_admin::set_streamer_quote(ctx, quote_usdc)
    }

    /// A verified Streamer's rent advance for the `open_market` instructions that follow.
    pub fn advance_rent(ctx: Context<AdvanceRent>, legs: u8) -> Result<()> {
        instructions::streamer_admin::advance_rent(ctx, legs)
    }

    /// A verified Streamer opens a market on their own coin; the vault seeds it.
    pub fn open_market(ctx: Context<OpenMarket>, args: OpenMarketArgs) -> Result<()> {
        instructions::open_market::open_market(ctx, args)
    }

    /// Permissionless, after `settle_position`: return the vault-side rent to the pool.
    pub fn close_market_accounts(ctx: Context<CloseMarketAccounts>) -> Result<()> {
        instructions::streamer_admin::close_market_accounts(ctx)
    }
}
