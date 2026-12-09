//! LP vault: seeding a market, `harvest`, `settle_position` and the 80/10/10 fee sweep.
//!
//! The vault owns an `LpPosition` in each market it seeds (owner = the vault PDA) and two
//! token accounts per market that hold the YES and NO the position releases. `harvest` and
//! `settle_position` are permissionless, and correctness never depends on `harvest`:
//! `settle_position` redeems whatever is left.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount, Transfer};

use crate::errors::{PmAmmError, VaultError};
use crate::lp_core::{add_liquidity, take_residuals};
use crate::settlement;
use crate::state::{LpPosition, Market};
use crate::vault::*;
use crate::vault_math::{seed_v0, split_fees};

#[derive(Accounts)]
#[instruction(coin: Pubkey, liquidity_cap: u64, streamer: Pubkey)]
pub struct SeedMarket<'info> {
    #[account(mut, address = vault.opener @ VaultError::NotOpener)]
    pub opener: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(mut, address = vault.usdc)]
    pub usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        init_if_needed, payer = opener, space = CoinBook::LEN,
        seeds = [COIN_SEED, coin.as_ref()], bump,
    )]
    pub coin_book: Box<Account<'info, CoinBook>>,

    #[account(
        init, payer = opener, space = VaultMarket::LEN,
        seeds = [VAULT_MARKET_SEED, market.key().as_ref()], bump,
    )]
    pub vault_market: Box<Account<'info, VaultMarket>>,

    #[account(
        mut,
        has_one = yes_mint,
        has_one = no_mint,
        constraint = market.vault == market_vault.key() @ PmAmmError::InvalidVault,
        constraint = market.collateral_mint == vault.collateral_mint @ VaultError::BadMarketForVault,
    )]
    pub market: Box<Account<'info, Market>>,

    #[account(mut)]
    pub market_vault: Box<Account<'info, TokenAccount>>,

    pub yes_mint: Box<Account<'info, Mint>>,
    pub no_mint: Box<Account<'info, Mint>>,

    #[account(
        init, payer = opener,
        token::mint = yes_mint, token::authority = vault,
        seeds = [VAULT_YES_SEED, market.key().as_ref()], bump,
    )]
    pub vault_yes: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = opener,
        token::mint = no_mint, token::authority = vault,
        seeds = [VAULT_NO_SEED, market.key().as_ref()], bump,
    )]
    pub vault_no: Box<Account<'info, TokenAccount>>,

    #[account(
        init, payer = opener, space = LpPosition::LEN,
        seeds = [LpPosition::SEED, market.key().as_ref(), vault.key().as_ref()], bump,
    )]
    pub lp_position: Box<Account<'info, LpPosition>>,

    pub collateral_mint: Box<Account<'info, Mint>>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

/// Seed `market` from the vault. `liquidity_cap` is the coin's Liquidity cap at this
/// market's d (1.2% x Q x d, see `vault_math::liquidity_cap`), supplied by the opener.
pub fn seed_market(
    ctx: Context<SeedMarket>,
    coin: Pubkey,
    liquidity_cap: u64,
    streamer: Pubkey,
) -> Result<()> {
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
        opener: a.opener.key(),
        lp_bump: ctx.bumps.lp_position,
        coin,
        liquidity_cap,
        streamer,
        rent: 0,
    })
    .map(|_| ())
}

/// Everything `seed_core` touches, so `seed_market` and the Streamer-signed `open_market`
/// share one seeding path.
pub struct SeedParts<'a, 'info> {
    pub vault: &'a mut Account<'info, Vault>,
    pub usdc: &'a Account<'info, TokenAccount>,
    pub coin_book: &'a mut Account<'info, CoinBook>,
    pub vault_market: &'a mut Account<'info, VaultMarket>,
    pub market: &'a mut Account<'info, Market>,
    pub market_vault: AccountInfo<'info>,
    pub lp_position: &'a mut Account<'info, LpPosition>,
    pub collateral_decimals: u8,
    pub token_program: Pubkey,
    pub opener: Pubkey,
    pub lp_bump: u8,
    pub coin: Pubkey,
    pub liquidity_cap: u64,
    pub streamer: Pubkey,
    /// Rent fronted from the rent pool, recorded for the refund.
    pub rent: u64,
}

/// Returns V0.
pub fn seed_core(p: SeedParts) -> Result<u64> {
    let now = Clock::get()?.unix_timestamp;
    let vault_key = p.vault.key();
    require!(now < p.vault.epoch_end_ts, VaultError::GameDayEnded);
    require!(p.streamer != Pubkey::default(), VaultError::BadMarketForVault);

    {
        let m = &p.market;
        // Fees must come home to the vault, split 80/10/10, and nobody has seeded yet.
        require_keys_eq!(m.fee_recipient, vault_key, VaultError::BadMarketForVault);
        require!(m.total_lp_shares == 0 && !m.resolved, VaultError::BadMarketForVault);
    }

    let book = p.coin_book;
    if book.open_markets == 0 && book.total_v0 == 0 {
        book.coin = p.coin;
    }
    let min_v0 = 50 * 10u64.pow(p.collateral_decimals as u32);
    let v0 = seed_v0(p.liquidity_cap, p.vault.epoch_nav, &book.math(), min_v0)
        .ok_or(VaultError::NotEnoughLiquidity)?;
    require!(v0 <= p.usdc.amount, VaultError::NotEnoughLiquidity);

    book.min_cap = book.math().effective_cap(p.liquidity_cap);
    book.open_markets += 1;
    book.total_v0 += v0;

    let market_key = p.market.key();
    p.market.streamer = p.streamer;
    p.market.product = p.vault.product_recipient;
    add_liquidity(p.market, p.lp_position, market_key, vault_key, p.lp_bump, v0, now)?;

    let vm = p.vault_market;
    vm.market = market_key;
    vm.coin = p.coin;
    vm.v0 = v0;
    vm.returned = 0;
    vm.opener = p.opener;
    vm.closed = false;
    vm.rent = p.rent;

    let v = p.vault;
    v.open_markets += 1;
    v.v0_outstanding += v0;
    let bump = v.bump;
    let seeds = [VAULT_SEED, std::slice::from_ref(&bump)];
    token::transfer(
        CpiContext::new_with_signer(
            p.token_program,
            Transfer {
                from: p.usdc.to_account_info(),
                to: p.market_vault,
                authority: v.to_account_info(),
            },
            &[&seeds],
        ),
        v0,
    )?;
    emit!(MarketSeeded { market: market_key, coin: p.coin, v0 });
    Ok(v0)
}

/// The accounts `harvest` and `settle_position` share.
#[derive(Accounts)]
pub struct VaultPosition<'info> {
    /// Anyone.
    pub caller: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(mut, address = vault.usdc)]
    pub usdc: Box<Account<'info, TokenAccount>>,

    #[account(mut, seeds = [COIN_SEED, vault_market.coin.as_ref()], bump)]
    pub coin_book: Box<Account<'info, CoinBook>>,

    #[account(
        mut,
        seeds = [VAULT_MARKET_SEED, market.key().as_ref()], bump,
        constraint = vault_market.market == market.key(),
        constraint = !vault_market.closed @ VaultError::PositionClosed,
    )]
    pub vault_market: Box<Account<'info, VaultMarket>>,

    #[account(
        mut,
        has_one = yes_mint,
        has_one = no_mint,
        constraint = market.vault == market_vault.key() @ PmAmmError::InvalidVault,
    )]
    pub market: Box<Account<'info, Market>>,

    #[account(mut)]
    pub market_vault: Box<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub yes_mint: Box<Account<'info, Mint>>,
    #[account(mut)]
    pub no_mint: Box<Account<'info, Mint>>,

    #[account(mut, seeds = [VAULT_YES_SEED, market.key().as_ref()], bump)]
    pub vault_yes: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [VAULT_NO_SEED, market.key().as_ref()], bump)]
    pub vault_no: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        seeds = [LpPosition::SEED, market.key().as_ref(), vault.key().as_ref()],
        bump = lp_position.bump,
    )]
    pub lp_position: Box<Account<'info, LpPosition>>,

    pub token_program: Program<'info, Token>,
}

/// Take what the position has released and mint it to the vault's token accounts.
fn mint_released(ctx: &mut Context<VaultPosition>, now: i64) -> Result<()> {
    let (yes, no) = take_residuals(&mut ctx.accounts.market, &mut ctx.accounts.lp_position, now)?;
    let id = ctx.accounts.market.market_id.to_le_bytes();
    let bump = ctx.accounts.market.bump;
    let seeds = [Market::SEED, id.as_ref(), std::slice::from_ref(&bump)];
    let tp = ctx.accounts.token_program.key();
    for (mint, to, n) in [
        (&ctx.accounts.yes_mint, &ctx.accounts.vault_yes, yes),
        (&ctx.accounts.no_mint, &ctx.accounts.vault_no, no),
    ] {
        if n > 0 {
            token::mint_to(
                CpiContext::new_with_signer(
                    tp,
                    MintTo {
                        mint: mint.to_account_info(),
                        to: to.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[&seeds],
                ),
                n,
            )?;
        }
    }
    ctx.accounts.vault_yes.reload()?;
    ctx.accounts.vault_no.reload()?;
    Ok(())
}

fn burn_from_vault(ctx: &Context<VaultPosition>, which_yes: bool, n: u64) -> Result<()> {
    if n == 0 {
        return Ok(());
    }
    let bump = ctx.accounts.vault.bump;
    let seeds = [VAULT_SEED, std::slice::from_ref(&bump)];
    let (mint, from) = if which_yes {
        (&ctx.accounts.yes_mint, &ctx.accounts.vault_yes)
    } else {
        (&ctx.accounts.no_mint, &ctx.accounts.vault_no)
    };
    token::burn(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Burn {
                mint: mint.to_account_info(),
                from: from.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
            },
            &[&seeds],
        ),
        n,
    )
}

fn pay_vault(ctx: &Context<VaultPosition>, amount: u64) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    require!(
        ctx.accounts.market_vault.amount >= amount,
        PmAmmError::InsufficientVault
    );
    let id = ctx.accounts.market.market_id.to_le_bytes();
    let bump = ctx.accounts.market.bump;
    let seeds = [Market::SEED, id.as_ref(), std::slice::from_ref(&bump)];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.market_vault.to_account_info(),
                to: ctx.accounts.usdc.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            &[&seeds],
        ),
        amount,
    )
}

/// Merge released YES+NO pairs back to idle USDC. Optional: `settle_position` returns
/// everything regardless.
pub fn harvest(mut ctx: Context<VaultPosition>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(!ctx.accounts.market.resolved, PmAmmError::MarketAlreadyResolved);
    mint_released(&mut ctx, now)?;
    let pairs = ctx.accounts.vault_yes.amount.min(ctx.accounts.vault_no.amount);
    require!(pairs > 0, VaultError::NothingToHarvest);
    burn_from_vault(&ctx, true, pairs)?;
    burn_from_vault(&ctx, false, pairs)?;
    pay_vault(&ctx, pairs)?;

    // Principal accounting for the TVL cap: only up to what is still outstanding.
    let vm = &mut ctx.accounts.vault_market;
    let back = pairs.min(vm.v0 - vm.returned);
    vm.returned += back;
    ctx.accounts.vault.v0_outstanding -= back;
    Ok(())
}

/// After the market settles (or Expires as a Split): redeem the vault's whole position to
/// idle USDC, mark it closed, and free its slot in the coin's headroom.
pub fn settle_position(mut ctx: Context<VaultPosition>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(ctx.accounts.market.resolved, PmAmmError::MarketNotResolved);
    let outcome = ctx
        .accounts
        .market
        .get_outcome()
        .ok_or(PmAmmError::MarketNotResolved)?;
    mint_released(&mut ctx, now)?;
    let (y, n) = (ctx.accounts.vault_yes.amount, ctx.accounts.vault_no.amount);
    let payout = settlement::payout(outcome, y, n);
    burn_from_vault(&ctx, true, y)?;
    burn_from_vault(&ctx, false, n)?;
    pay_vault(&ctx, payout)?;

    let vm = &mut ctx.accounts.vault_market;
    let outstanding = vm.v0 - vm.returned;
    vm.returned = vm.v0;
    vm.closed = true;
    let v0 = vm.v0;
    let v = &mut ctx.accounts.vault;
    v.v0_outstanding -= outstanding;
    v.open_markets -= 1;
    let b = &mut ctx.accounts.coin_book;
    b.total_v0 -= v0;
    b.open_markets -= 1;
    if b.open_markets == 0 {
        b.min_cap = 0;
    }
    Ok(())
}

/// Pay a settled, vault-seeded market's fees 80/10/10: the vault's USDC, the Streamer and
/// the product. All of it comes out of the market's fee vault, never the vault's USDC.
#[derive(Accounts)]
pub struct SweepFeesSplit<'info> {
    pub signer: Signer<'info>,

    #[account(has_one = fee_vault @ PmAmmError::InvalidVault)]
    pub market: Box<Account<'info, Market>>,

    #[account(mut)]
    pub fee_vault: Box<Account<'info, TokenAccount>>,

    #[account(mut, seeds = [VAULT_USDC_SEED], bump)]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = streamer_usdc.owner == market.streamer @ PmAmmError::Unauthorized,
        constraint = streamer_usdc.mint == market.collateral_mint @ PmAmmError::InvalidVault,
    )]
    pub streamer_usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = product_usdc.owner == market.product @ PmAmmError::Unauthorized,
        constraint = product_usdc.mint == market.collateral_mint @ PmAmmError::InvalidVault,
    )]
    pub product_usdc: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn sweep_fees_split(ctx: Context<SweepFeesSplit>) -> Result<()> {
    let m = &ctx.accounts.market;
    require!(m.resolved, PmAmmError::MarketNotResolved);
    require!(m.streamer != Pubkey::default(), VaultError::BadMarketForVault);
    let fees = ctx.accounts.fee_vault.amount;
    require!(fees > 0, PmAmmError::NothingToClaim);
    let (to_vault, to_streamer, to_product) = split_fees(fees);
    let id = m.market_id.to_le_bytes();
    let seeds = [Market::SEED, id.as_ref(), std::slice::from_ref(&m.bump)];
    for (to, n) in [
        (&ctx.accounts.vault_usdc, to_vault),
        (&ctx.accounts.streamer_usdc, to_streamer),
        (&ctx.accounts.product_usdc, to_product),
    ] {
        if n > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    Transfer {
                        from: ctx.accounts.fee_vault.to_account_info(),
                        to: to.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[&seeds],
                ),
                n,
            )?;
        }
    }
    Ok(())
}
