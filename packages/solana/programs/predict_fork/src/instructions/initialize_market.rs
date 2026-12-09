//! Open a market with an explicit open time and Cutoff.
//! Creates the Market PDA, the YES/NO mint PDAs, the vault and the per-market fee vault.
//! Nobody reports its result: `settle` reads it from the Readings program.

use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};
use game_day_math::LOOKBACK_SECS;

use crate::errors::PmAmmError;
use crate::state::{Market, Template};

pub const YES_MINT_SEED: &[u8] = b"yes_mint";
pub const NO_MINT_SEED: &[u8] = b"no_mint";
pub const VAULT_SEED: &[u8] = b"vault";
pub const FEE_VAULT_SEED: &[u8] = b"fee_vault";

/// The flat fee when a market doesn't set its own: 5%.
pub const DEFAULT_FEE_BPS: u16 = 500;
/// No market may charge more than this on the USDC leg: 10%.
pub const MAX_FEE_BPS: u16 = 1_000;
/// Trading must stay open at least this long.
pub const MIN_TRADING_SECS: i64 = 60;
/// A market can't be opened further out than this.
pub const MAX_WINDOW_SECS: i64 = 7 * 24 * 60 * 60;

/// Everything that fixes a market's timeline and how it settles.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct MarketTerms {
    /// Nobody can deposit or swap before this. At or after `start_pinned_at`, so the
    /// start Reading's lookback has closed.
    pub open_ts: i64,
    pub start_pinned_at: i64,
    /// The end Reading's pinned time. The Cutoff is this minus the 30 s lookback.
    pub end_pinned_at: i64,
    pub template: Template,
    /// The key the Readings program files this market's Readings under.
    pub reading_market: Pubkey,
    /// `None` takes `DEFAULT_FEE_BPS`.
    pub fee_bps: Option<u16>,
    /// 0 = 50/50, else 100..=9900.
    pub initial_price_bps: u16,
    /// Who `sweep_fees` pays after settlement.
    pub fee_recipient: Pubkey,
}

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct InitializeMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = Market::LEN,
        seeds = [Market::SEED, market_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub market: Box<Account<'info, Market>>,

    /// The collateral mint. The YES/NO mints are created with the same decimals, so
    /// "1 collateral unit = 1 winning token" holds.
    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = authority,
        mint::decimals = collateral_mint.decimals,
        mint::authority = market,
        seeds = [YES_MINT_SEED, market.key().as_ref()],
        bump,
    )]
    pub yes_mint: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = authority,
        mint::decimals = collateral_mint.decimals,
        mint::authority = market,
        seeds = [NO_MINT_SEED, market.key().as_ref()],
        bump,
    )]
    pub no_mint: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = authority,
        token::mint = collateral_mint,
        token::authority = market,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump,
    )]
    pub vault: Box<Account<'info, TokenAccount>>,

    /// Holds this market's fees until it settles. One per market, so no swap writes a
    /// shared account.
    #[account(
        init,
        payer = authority,
        token::mint = collateral_mint,
        token::authority = market,
        seeds = [FEE_VAULT_SEED, market.key().as_ref()],
        bump,
    )]
    pub fee_vault: Box<Account<'info, TokenAccount>>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

/// The accounts a market points at.
pub struct MarketKeys {
    pub collateral_mint: Pubkey,
    pub yes_mint: Pubkey,
    pub no_mint: Pubkey,
    pub vault: Pubkey,
    pub fee_vault: Pubkey,
}

pub fn handler(
    ctx: Context<InitializeMarket>,
    market_id: u64,
    name: String,
    terms: MarketTerms,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let keys = MarketKeys {
        collateral_mint: ctx.accounts.collateral_mint.key(),
        yes_mint: ctx.accounts.yes_mint.key(),
        no_mint: ctx.accounts.no_mint.key(),
        vault: ctx.accounts.vault.key(),
        fee_vault: ctx.accounts.fee_vault.key(),
    };
    let authority = ctx.accounts.authority.key();
    let bump = ctx.bumps.market;
    fill_market(&mut ctx.accounts.market, now, authority, market_id, &name, terms, &keys, bump)
}

/// Validate the terms and write a fresh market. Shared by `initialize_market` and the
/// Streamer-signed `open_market`.
pub fn fill_market(
    market: &mut Market,
    now: i64,
    authority: Pubkey,
    market_id: u64,
    name: &str,
    terms: MarketTerms,
    keys: &MarketKeys,
    bump: u8,
) -> Result<()> {
    /// Permitted explicit initial price range (1% to 99% in basis points).
    const MIN_INIT_PRICE_BPS: u16 = 100;
    const MAX_INIT_PRICE_BPS: u16 = 9900;

    let cutoff = terms
        .end_pinned_at
        .checked_sub(LOOKBACK_SECS)
        .ok_or(PmAmmError::InvalidWindow)?;
    require!(
        terms.open_ts >= terms.start_pinned_at,
        PmAmmError::InvalidWindow
    );
    require!(
        terms.open_ts.saturating_add(MIN_TRADING_SECS) <= cutoff,
        PmAmmError::InvalidWindow
    );
    require!(cutoff > now, PmAmmError::InvalidDuration);
    require!(
        terms.end_pinned_at <= now.saturating_add(MAX_WINDOW_SECS),
        PmAmmError::InvalidDuration
    );
    require!(
        !name.is_empty() && name.len() <= 64,
        PmAmmError::InvalidName
    );
    require!(
        terms.initial_price_bps == 0
            || (MIN_INIT_PRICE_BPS..=MAX_INIT_PRICE_BPS).contains(&terms.initial_price_bps),
        PmAmmError::InvalidPrice
    );
    let fee_bps = terms.fee_bps.unwrap_or(DEFAULT_FEE_BPS);
    require!(fee_bps <= MAX_FEE_BPS, PmAmmError::FeeTooHigh);

    market.authority = authority;
    market.market_id = market_id;
    market.collateral_mint = keys.collateral_mint;
    market.yes_mint = keys.yes_mint;
    market.no_mint = keys.no_mint;
    market.vault = keys.vault;
    market.start_ts = now;
    market.end_ts = cutoff;

    let mut name_bytes = [0u8; 64];
    name_bytes[..name.len()].copy_from_slice(name.as_bytes());
    market.name = name_bytes;

    // The AMM starts empty: the first deposit bootstraps L_0.
    market.l_zero = 0;
    market.reserve_yes = 0;
    market.reserve_no = 0;
    market.last_accrual_ts = now;
    market.cum_yes_per_share = 0;
    market.cum_no_per_share = 0;
    market.total_yes_distributed = 0;
    market.total_no_distributed = 0;
    market.total_lp_shares = 0;
    market.resolved = false;
    market.outcome = 0;
    market.bump = bump;
    market.initial_price_bps = terms.initial_price_bps;
    market.unclaimed_excess_yes = 0;
    market.unclaimed_excess_no = 0;

    market.open_ts = terms.open_ts;
    market.fee_bps = fee_bps;
    match terms.template {
        Template::UpOrDown => {
            market.template = 0;
            market.threshold_lamports = 0;
        }
        Template::AboveMarketCap { threshold_lamports } => {
            market.template = 1;
            market.threshold_lamports = threshold_lamports;
        }
    }
    market.reading_market = terms.reading_market;
    market.start_pinned_at = terms.start_pinned_at;
    market.end_pinned_at = terms.end_pinned_at;
    market.fee_vault = keys.fee_vault;
    market.fee_recipient = terms.fee_recipient;
    market.settled_at = 0;
    market.streamer = Pubkey::default();
    market.product = Pubkey::default();

    Ok(())
}
