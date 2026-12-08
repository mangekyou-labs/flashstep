//! LP vault: queued deposits and withdrawals. Nothing here mints or burns shares; the
//! queue only parks USDC or shares in escrow until `roll_epoch`.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::VaultError;
use crate::vault::*;

fn vault_seeds(bump: &u8) -> [&[u8]; 2] {
    [VAULT_SEED, std::slice::from_ref(bump)]
}

#[derive(Accounts)]
pub struct RequestDeposit<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(
        mut,
        constraint = user_usdc.owner == owner.key(),
        constraint = user_usdc.mint == vault.collateral_mint,
    )]
    pub user_usdc: Box<Account<'info, TokenAccount>>,

    #[account(mut, address = vault.queue_usdc)]
    pub queue_usdc: Box<Account<'info, TokenAccount>>,

    #[account(address = vault.usdc)]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        init_if_needed, payer = owner, space = QueuedDeposit::LEN,
        seeds = [QDEP_SEED, owner.key().as_ref()], bump,
    )]
    pub entry: Box<Account<'info, QueuedDeposit>>,

    /// CHECK: the `Allow` PDA for the owner; read only when the allowlist is on.
    #[account(seeds = [ALLOW_SEED, owner.key().as_ref()], bump)]
    pub allow: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

pub fn request_deposit(ctx: Context<RequestDeposit>, amount: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let v = &mut ctx.accounts.vault;
    require!(now < v.epoch_end_ts, VaultError::GameDayEnded);
    require!(amount > 0, VaultError::ZeroAmount);
    if v.allowlist_on {
        let a = &ctx.accounts.allow;
        require!(
            a.owner == &crate::ID && !a.data_is_empty(),
            VaultError::NotAllowlisted
        );
    }
    let tvl = (ctx.accounts.vault_usdc.amount as u128)
        + v.v0_outstanding as u128
        + v.queued_deposit_total as u128
        + amount as u128;
    require!(tvl <= v.tvl_cap as u128, VaultError::TvlCapExceeded);

    let e = &mut ctx.accounts.entry;
    if e.amount == 0 {
        v.pending_deposits += 1;
    }
    e.owner = ctx.accounts.owner.key();
    e.amount = e.amount.checked_add(amount).ok_or(VaultError::TvlCapExceeded)?;
    v.queued_deposit_total += amount;

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.user_usdc.to_account_info(),
                to: ctx.accounts.queue_usdc.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        amount,
    )
}

#[derive(Accounts)]
pub struct CancelDeposit<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(
        mut,
        constraint = user_usdc.owner == owner.key(),
        constraint = user_usdc.mint == vault.collateral_mint,
    )]
    pub user_usdc: Box<Account<'info, TokenAccount>>,

    #[account(mut, address = vault.queue_usdc)]
    pub queue_usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        mut, close = owner,
        seeds = [QDEP_SEED, owner.key().as_ref()], bump,
        has_one = owner,
    )]
    pub entry: Box<Account<'info, QueuedDeposit>>,

    pub token_program: Program<'info, Token>,
}

pub fn cancel_deposit(ctx: Context<CancelDeposit>) -> Result<()> {
    let amount = ctx.accounts.entry.amount;
    let v = &mut ctx.accounts.vault;
    v.queued_deposit_total -= amount;
    v.pending_deposits -= 1;
    let bump = v.bump;
    let seeds = vault_seeds(&bump);
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.queue_usdc.to_account_info(),
                to: ctx.accounts.user_usdc.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
            },
            &[&seeds],
        ),
        amount,
    )
}

#[derive(Accounts)]
pub struct RequestWithdrawal<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(
        mut,
        constraint = user_shares.owner == owner.key(),
        constraint = user_shares.mint == vault.share_mint,
    )]
    pub user_shares: Box<Account<'info, TokenAccount>>,

    #[account(mut, address = vault.share_escrow)]
    pub share_escrow: Box<Account<'info, TokenAccount>>,

    #[account(
        init_if_needed, payer = owner, space = QueuedWithdrawal::LEN,
        seeds = [QWD_SEED, owner.key().as_ref()], bump,
    )]
    pub entry: Box<Account<'info, QueuedWithdrawal>>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

pub fn request_withdrawal(ctx: Context<RequestWithdrawal>, shares: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let v = &mut ctx.accounts.vault;
    require!(now < v.epoch_end_ts, VaultError::GameDayEnded);
    require!(shares > 0, VaultError::ZeroAmount);
    let e = &mut ctx.accounts.entry;
    if e.shares == 0 {
        v.pending_withdrawals += 1;
    }
    e.owner = ctx.accounts.owner.key();
    e.shares += shares;
    v.queued_withdraw_shares += shares;
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.user_shares.to_account_info(),
                to: ctx.accounts.share_escrow.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        shares,
    )
}

#[derive(Accounts)]
pub struct CancelWithdrawal<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(mut, seeds = [VAULT_SEED], bump = vault.bump)]
    pub vault: Box<Account<'info, Vault>>,

    #[account(
        mut,
        constraint = user_shares.owner == owner.key(),
        constraint = user_shares.mint == vault.share_mint,
    )]
    pub user_shares: Box<Account<'info, TokenAccount>>,

    #[account(mut, address = vault.share_escrow)]
    pub share_escrow: Box<Account<'info, TokenAccount>>,

    #[account(
        mut, close = owner,
        seeds = [QWD_SEED, owner.key().as_ref()], bump,
        has_one = owner,
    )]
    pub entry: Box<Account<'info, QueuedWithdrawal>>,

    pub token_program: Program<'info, Token>,
}

pub fn cancel_withdrawal(ctx: Context<CancelWithdrawal>) -> Result<()> {
    let shares = ctx.accounts.entry.shares;
    let v = &mut ctx.accounts.vault;
    v.queued_withdraw_shares -= shares;
    v.pending_withdrawals -= 1;
    let bump = v.bump;
    let seeds = vault_seeds(&bump);
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.share_escrow.to_account_info(),
                to: ctx.accounts.user_shares.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
            },
            &[&seeds],
        ),
        shares,
    )
}
