//! A verified Streamer opens a market themselves.
//!
//! The Streamer signs; Kora pays the transaction fee and the product's rent pool fronts the
//! rent (`advance_rent`, the instruction before this one). The program checks the Streamer
//! PDA, the menu's rules and V0 from the vault, and decides nothing about the outcome: the
//! threshold must match the finalized opening Reading, the window is the menu's, and the
//! seed price is held to the 10 to 90 cent band. A mirrored pair is two `open_market`
//! instructions that must sit side by side in one transaction, so it opens both sides or
//! neither.

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;
use anchor_spl::token::{Mint, Token, TokenAccount};
use game_day_math::above_cap::{MAX_SEED_BPS, MIN_SEED_BPS};
use readings::state::Reading;

use super::initialize_market::*;
use super::streamer_admin::open_rent;
use super::vault_market::{seed_core, SeedParts};
use crate::errors::{PmAmmError, VaultError};
use crate::state::{LpPosition, Market, Template};
use crate::streamer::*;
use crate::vault::{self as lpv, *};
use crate::vault_math::liquidity_cap;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct OpenMarketArgs {
    pub market_id: u64,
    pub name: String,
    pub menu: Menu,
    /// The id whose market address the Readings are filed under: this market's own id, or
    /// for a pair's High leg the Low leg's id.
    pub reading_id: u64,
    /// The opening Reading's pinned time.
    pub start_pinned_at: i64,
    /// Above a market cap only: lamports, within rounding of the menu's share of the
    /// opening Reading's cap. Zero for Up or down.
    pub threshold_lamports: u64,
    /// Zero (50/50) for Up or down; 1000..=9000 for a pair leg.
    pub initial_price_bps: u16,
}

#[derive(Accounts)]
#[instruction(args: OpenMarketArgs)]
pub struct OpenMarket<'info> {
    #[account(mut)]
    pub streamer: Signer<'info>,

    #[account(
        mut,
        seeds = [STREAMER_SEED, streamer.key().as_ref()], bump = streamer_pda.bump,
        constraint = streamer_pda.verified @ VaultError::NotVerified,
    )]
    pub streamer_pda: Box<Account<'info, Streamer>>,

    #[account(mut, seeds = [lpv::VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(mut, address = vault.usdc)]
    pub usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        init_if_needed, payer = streamer, space = CoinBook::LEN,
        seeds = [COIN_SEED, streamer_pda.mint.as_ref()], bump,
    )]
    pub coin_book: Box<Account<'info, CoinBook>>,

    #[account(
        init, payer = streamer, space = VaultMarket::LEN,
        seeds = [VAULT_MARKET_SEED, market.key().as_ref()], bump,
    )]
    pub vault_market: Box<Account<'info, VaultMarket>>,

    #[account(
        init, payer = streamer, space = Market::LEN,
        seeds = [Market::SEED, args.market_id.to_le_bytes().as_ref()], bump,
    )]
    pub market: Box<Account<'info, Market>>,

    #[account(address = vault.collateral_mint)]
    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(
        init, payer = streamer,
        mint::decimals = collateral_mint.decimals, mint::authority = market,
        seeds = [YES_MINT_SEED, market.key().as_ref()], bump,
    )]
    pub yes_mint: Box<Account<'info, Mint>>,

    #[account(
        init, payer = streamer,
        mint::decimals = collateral_mint.decimals, mint::authority = market,
        seeds = [NO_MINT_SEED, market.key().as_ref()], bump,
    )]
    pub no_mint: Box<Account<'info, Mint>>,

    #[account(
        init, payer = streamer,
        token::mint = collateral_mint, token::authority = market,
        seeds = [VAULT_SEED_MARKET, market.key().as_ref()], bump,
    )]
    pub market_vault: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = streamer,
        token::mint = collateral_mint, token::authority = market,
        seeds = [FEE_VAULT_SEED, market.key().as_ref()], bump,
    )]
    pub fee_vault: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = streamer,
        token::mint = yes_mint, token::authority = vault,
        seeds = [VAULT_YES_SEED, market.key().as_ref()], bump,
    )]
    pub vault_yes: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = streamer,
        token::mint = no_mint, token::authority = vault,
        seeds = [VAULT_NO_SEED, market.key().as_ref()], bump,
    )]
    pub vault_no: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = streamer, space = LpPosition::LEN,
        seeds = [LpPosition::SEED, market.key().as_ref(), vault.key().as_ref()], bump,
    )]
    pub lp_position: Box<Account<'info, LpPosition>>,

    /// The finalized opening Reading, owned by the Readings program.
    pub start_reading: Box<Account<'info, Reading>>,

    /// CHECK: the instructions sysvar.
    #[account(address = tx_ixs::SYSVAR_ID)]
    pub instructions: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

/// The market vault's seed (`initialize_market` calls it `VAULT_SEED`; the LP vault took
/// that name for its own state, so the market's keeps the literal).
const VAULT_SEED_MARKET: &[u8] = b"vault";

fn decode_open(ix: &tx_ixs::TxIx) -> Option<OpenMarketArgs> {
    if ix.program_id != crate::ID || !ix.data.starts_with(crate::instruction::OpenMarket::DISCRIMINATOR) {
        return None;
    }
    let mut rest = &ix.data[8..];
    OpenMarketArgs::deserialize(&mut rest).ok()
}

pub fn open_market(ctx: Context<OpenMarket>, args: OpenMarketArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let streamer_key = ctx.accounts.streamer.key();
    let market_key = ctx.accounts.market.key();
    let menu = args.menu;
    let leg = menu.leg();
    let end_pinned_at = args
        .start_pinned_at
        .checked_add(menu.window_secs())
        .ok_or(PmAmmError::InvalidWindow)?;

    // ---- the opening Reading: this coin, this time, finalized and not thin ----
    let reading_market = if leg == Leg::High {
        require!(args.reading_id != args.market_id, VaultError::BadMenu);
        Pubkey::find_program_address(&[Market::SEED, args.reading_id.to_le_bytes().as_ref()], &crate::ID).0
    } else {
        require!(args.reading_id == args.market_id, VaultError::BadMenu);
        market_key
    };
    let r = &ctx.accounts.start_reading;
    require_keys_eq!(r.market, reading_market, PmAmmError::WrongReading);
    require_eq!(r.pinned_at, args.start_pinned_at, PmAmmError::WrongReading);
    let expected = Pubkey::create_program_address(
        &[b"reading", r.market.as_ref(), &r.pinned_at.to_le_bytes(), &[r.bump]],
        &readings::ID,
    )
    .map_err(|_| error!(PmAmmError::WrongReading))?;
    require_keys_eq!(r.key(), expected, PmAmmError::WrongReading);
    require!(r.finalized, PmAmmError::ReadingNotFinalized);
    require!(!r.thin, PmAmmError::WrongReading);
    require_keys_eq!(r.mint, ctx.accounts.streamer_pda.mint, VaultError::WrongMint);
    // The Crank (or a slow Streamer) may delay an opening by this long, never more.
    require!(
        now >= args.start_pinned_at && now <= args.start_pinned_at + MAX_OPEN_DELAY_SECS,
        VaultError::OpenWindow
    );

    // ---- the menu's template rules ----
    let template = match menu.threshold_bps() {
        None => {
            require!(args.threshold_lamports == 0 && args.initial_price_bps == 0, VaultError::BadMenu);
            Template::UpOrDown
        }
        Some(bps) => {
            let cap = r.market_cap_lamports.ok_or(error!(VaultError::BadMenu))?;
            require!(threshold_matches(cap, bps, args.threshold_lamports), VaultError::BadMenu);
            require!(
                (MIN_SEED_BPS..=MAX_SEED_BPS).contains(&args.initial_price_bps),
                VaultError::BadMenu
            );
            Template::AboveMarketCap { threshold_lamports: args.threshold_lamports }
        }
    };

    // ---- one Up or down and one pair per Stream ----
    {
        let s = &mut ctx.accounts.streamer_pda;
        match leg {
            Leg::Single => {
                require!(now >= s.updown_busy_until, VaultError::StreamBusy);
                s.updown_market = market_key;
                s.updown_busy_until = end_pinned_at;
            }
            Leg::Low => {
                require!(now >= s.pair_busy_until, VaultError::StreamBusy);
                s.pair_low = market_key;
                s.pair_high = Pubkey::default();
                s.pair_busy_until = end_pinned_at;
            }
            Leg::High => {
                require_keys_eq!(s.pair_low, reading_market, VaultError::PairIncomplete);
                require!(
                    s.pair_high == Pubkey::default() && s.pair_busy_until == end_pinned_at,
                    VaultError::PairIncomplete
                );
                s.pair_high = market_key;
            }
        }
    }

    // ---- a pair's legs sit side by side, or neither opens ----
    if let Some(partner) = menu.partner() {
        let info = ctx.accounts.instructions.to_account_info();
        let data = info.try_borrow_data()?;
        let cur = tx_ixs::current_index(&data).ok_or(error!(VaultError::PairIncomplete))?;
        let other = if leg == Leg::Low {
            tx_ixs::at(&data, cur + 1)
        } else {
            cur.checked_sub(1).and_then(|i| tx_ixs::at(&data, i))
        }
        .ok_or(error!(VaultError::PairIncomplete))?;
        let o = decode_open(&other).ok_or(error!(VaultError::PairIncomplete))?;
        require!(
            other.first_account == Some(streamer_key)
                && o.menu == partner
                && o.start_pinned_at == args.start_pinned_at
                && if leg == Leg::Low { o.reading_id == args.market_id } else { o.market_id == args.reading_id },
            VaultError::PairIncomplete
        );
    }

    // ---- create the market and seed it from the vault ----
    let terms = MarketTerms {
        open_ts: now,
        start_pinned_at: args.start_pinned_at,
        end_pinned_at,
        template,
        reading_market,
        fee_bps: None,
        initial_price_bps: args.initial_price_bps,
        fee_recipient: ctx.accounts.vault.key(),
    };
    let keys = MarketKeys {
        collateral_mint: ctx.accounts.collateral_mint.key(),
        yes_mint: ctx.accounts.yes_mint.key(),
        no_mint: ctx.accounts.no_mint.key(),
        vault: ctx.accounts.market_vault.key(),
        fee_vault: ctx.accounts.fee_vault.key(),
    };
    fill_market(
        &mut ctx.accounts.market, now, streamer_key, args.market_id, &args.name, terms, &keys,
        ctx.bumps.market,
    )?;

    // V0 comes from the vault: 1.2% x Q x d, then the vault's 2% and the coin's headroom.
    let cap = liquidity_cap(ctx.accounts.streamer_pda.quote_usdc, menu.distance_bps());
    let a = ctx.accounts;
    seed_core(SeedParts {
        vault: &mut a.vault,
        usdc: &a.usdc,
        coin_book: &mut a.coin_book,
        vault_market: &mut a.vault_market,
        market: &mut a.market,
        market_vault: a.market_vault.to_account_info(),
        lp_position: &mut a.lp_position,
        collateral_decimals: a.collateral_mint.decimals,
        token_program: a.token_program.key(),
        opener: streamer_key,
        lp_bump: ctx.bumps.lp_position,
        coin: a.streamer_pda.mint,
        liquidity_cap: cap,
        streamer: streamer_key,
        rent: open_rent(true)?,
    })?;
    Ok(())
}
