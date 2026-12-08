//! Deposit USDC liquidity into a market. Bootstraps L_0 on first deposit.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::lp_core::add_liquidity;
use crate::state::{LpPosition, Market};

#[derive(Accounts)]
pub struct DepositLiquidity<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,

    #[account(
        mut,
        has_one = collateral_mint,
        has_one = vault,
    )]
    pub market: Box<Account<'info, Market>>,

    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = user_collateral.mint == market.collateral_mint,
        constraint = user_collateral.owner == signer.key(),
    )]
    pub user_collateral: Box<Account<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = signer,
        space = LpPosition::LEN,
        seeds = [LpPosition::SEED, market.key().as_ref(), signer.key().as_ref()],
        bump,
    )]
    pub lp_position: Box<Account<'info, LpPosition>>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

/// Deposit USDC into the pool, receive LP shares.
pub fn handler(ctx: Context<DepositLiquidity>, amount: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market_key = ctx.accounts.market.key();
    let owner = ctx.accounts.signer.key();
    add_liquidity(
        &mut ctx.accounts.market,
        &mut ctx.accounts.lp_position,
        market_key,
        owner,
        ctx.bumps.lp_position,
        amount,
        now,
    )?;
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.user_collateral.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.signer.to_account_info(),
            },
        ),
        amount,
    )
}
