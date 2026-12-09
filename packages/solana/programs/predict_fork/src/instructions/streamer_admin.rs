//! Streamer registry and the rent pool.
//!
//! Only the registry authority (the vault's Squads 2-of-3) creates a Streamer or sets
//! `verified`. The product funds the rent pool; `advance_rent` lends a verified Streamer
//! exactly the rent of the accounts one opening creates, and `close_market_accounts`
//! returns what can be reclaimed once the vault's position is closed.

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;
use anchor_spl::token::{self, CloseAccount, Token, TokenAccount};

use crate::errors::VaultError;
use crate::state::{LpPosition, Market};
use crate::streamer::*;
use crate::vault::*;

#[derive(Accounts)]
pub struct InitRentPool<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = RentPool::LEN, seeds = [RENT_POOL_SEED], bump)]
    pub rent_pool: Account<'info, RentPool>,
    pub system_program: Program<'info, System>,
}

pub fn init_rent_pool(ctx: Context<InitRentPool>) -> Result<()> {
    ctx.accounts.rent_pool.bump = ctx.bumps.rent_pool;
    Ok(())
}

#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct SetStreamer<'info> {
    #[account(mut, address = vault.authority @ VaultError::NotAuthority)]
    pub authority: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    #[account(
        init_if_needed, payer = authority, space = Streamer::LEN,
        seeds = [STREAMER_SEED, wallet.as_ref()], bump,
    )]
    pub streamer: Account<'info, Streamer>,
    pub system_program: Program<'info, System>,
}

/// Registry authority only: link a wallet to a Stream and mint and set the verified flag.
pub fn set_streamer(
    ctx: Context<SetStreamer>,
    wallet: Pubkey,
    stream_id: [u8; 32],
    mint: Pubkey,
    verified: bool,
    quote_usdc: u64,
) -> Result<()> {
    let s = &mut ctx.accounts.streamer;
    s.wallet = wallet;
    s.stream_id = stream_id;
    s.mint = mint;
    s.verified = verified;
    s.quote_usdc = quote_usdc;
    s.bump = ctx.bumps.streamer;
    emit!(StreamerSet { wallet, mint, verified });
    Ok(())
}

#[derive(Accounts)]
pub struct SetStreamerQuote<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    #[account(mut, seeds = [STREAMER_SEED, streamer.wallet.as_ref()], bump = streamer.bump)]
    pub streamer: Account<'info, Streamer>,
}

/// The registry authority or the vault's opener (the Crank key) refreshes the quote
/// reserve Q that the Liquidity cap reads. It cannot touch `verified`.
pub fn set_streamer_quote(ctx: Context<SetStreamerQuote>, quote_usdc: u64) -> Result<()> {
    let k = ctx.accounts.signer.key();
    let v = &ctx.accounts.vault;
    require!(k == v.authority || k == v.opener, VaultError::NotAuthority);
    ctx.accounts.streamer.quote_usdc = quote_usdc;
    Ok(())
}

/// Rent of the accounts one opening creates (without the coin book, which is per coin).
pub fn open_rent(coin_book_exists: bool) -> Result<u64> {
    let r = Rent::get()?;
    let mut t = r.minimum_balance(Market::LEN)
        + 2 * r.minimum_balance(82)
        + 4 * r.minimum_balance(165)
        + r.minimum_balance(VaultMarket::LEN)
        + r.minimum_balance(LpPosition::LEN);
    if !coin_book_exists {
        t += r.minimum_balance(CoinBook::LEN);
    }
    Ok(t)
}

#[derive(Accounts)]
pub struct AdvanceRent<'info> {
    #[account(mut)]
    pub streamer: Signer<'info>,
    #[account(
        seeds = [STREAMER_SEED, streamer.key().as_ref()], bump = streamer_pda.bump,
        constraint = streamer_pda.verified @ VaultError::NotVerified,
    )]
    pub streamer_pda: Account<'info, Streamer>,
    #[account(mut, seeds = [RENT_POOL_SEED], bump = rent_pool.bump)]
    pub rent_pool: Account<'info, RentPool>,
    /// CHECK: the coin's book PDA; only its existence is read.
    #[account(seeds = [COIN_SEED, streamer_pda.mint.as_ref()], bump)]
    pub coin_book: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar.
    #[account(address = tx_ixs::SYSVAR_ID)]
    pub instructions: UncheckedAccount<'info>,
}

/// Lend the Streamer the rent of this opening's accounts, to be spent in the same
/// transaction: the next `legs` instructions must be this program's `open_market` signed
/// by the same Streamer. The product's rent pool pays; Kora pays only the fee.
pub fn advance_rent(ctx: Context<AdvanceRent>, legs: u8) -> Result<()> {
    require!(legs == 1 || legs == 2, VaultError::ZeroAmount);
    let info = ctx.accounts.instructions.to_account_info();
    let data = info.try_borrow_data()?;
    let cur = tx_ixs::current_index(&data).ok_or(error!(VaultError::RentNotSpent))?;
    for i in 1..=legs as usize {
        let ix = tx_ixs::at(&data, cur + i).ok_or(error!(VaultError::RentNotSpent))?;
        require!(
            ix.program_id == crate::ID
                && ix.data.starts_with(crate::instruction::OpenMarket::DISCRIMINATOR)
                && ix.first_account == Some(ctx.accounts.streamer.key()),
            VaultError::RentNotSpent
        );
    }
    drop(data);
    let book_exists = ctx.accounts.coin_book.lamports() > 0;
    let mut amount = open_rent(book_exists)?;
    if legs == 2 {
        amount += open_rent(true)?;
    }
    let pool = ctx.accounts.rent_pool.to_account_info();
    let floor = Rent::get()?.minimum_balance(RentPool::LEN);
    require!(pool.lamports() >= floor + amount, VaultError::RentPoolEmpty);
    **pool.try_borrow_mut_lamports()? -= amount;
    **ctx.accounts.streamer.to_account_info().try_borrow_mut_lamports()? += amount;
    ctx.accounts.rent_pool.advanced += amount;
    Ok(())
}

#[derive(Accounts)]
pub struct CloseMarketAccounts<'info> {
    pub caller: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    #[account(mut, seeds = [RENT_POOL_SEED], bump = rent_pool.bump)]
    pub rent_pool: Account<'info, RentPool>,
    pub market: Account<'info, Market>,
    #[account(
        mut, close = rent_pool,
        seeds = [VAULT_MARKET_SEED, market.key().as_ref()], bump,
        constraint = vault_market.closed @ VaultError::PositionNotClosed,
        constraint = vault_market.rent > 0 @ VaultError::NotStreamerOpened,
    )]
    pub vault_market: Account<'info, VaultMarket>,
    #[account(mut, seeds = [VAULT_YES_SEED, market.key().as_ref()], bump)]
    pub vault_yes: Account<'info, TokenAccount>,
    #[account(mut, seeds = [VAULT_NO_SEED, market.key().as_ref()], bump)]
    pub vault_no: Account<'info, TokenAccount>,
    #[account(
        mut, close = rent_pool,
        seeds = [LpPosition::SEED, market.key().as_ref(), vault.key().as_ref()],
        bump = lp_position.bump,
    )]
    pub lp_position: Account<'info, LpPosition>,
    pub token_program: Program<'info, Token>,
}

/// After `settle_position`: close the vault's own accounts for the market and return their
/// rent to the pool. (Mints cannot be closed on classic SPL Token, and the Market, its
/// vault and fee vault stay for claims and the fee sweep, so their rent is not reclaimed.)
pub fn close_market_accounts(ctx: Context<CloseMarketAccounts>) -> Result<()> {
    let mut back = ctx.accounts.vault_market.to_account_info().lamports()
        + ctx.accounts.lp_position.to_account_info().lamports();
    let bump = ctx.accounts.vault.bump;
    let seeds = [VAULT_SEED, std::slice::from_ref(&bump)];
    for acc in [&ctx.accounts.vault_yes, &ctx.accounts.vault_no] {
        require!(acc.amount == 0, VaultError::PositionNotClosed);
        back += acc.to_account_info().lamports();
        token::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            CloseAccount {
                account: acc.to_account_info(),
                destination: ctx.accounts.rent_pool.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
            },
            &[&seeds],
        ))?;
    }
    ctx.accounts.rent_pool.refunded += back;
    Ok(())
}
