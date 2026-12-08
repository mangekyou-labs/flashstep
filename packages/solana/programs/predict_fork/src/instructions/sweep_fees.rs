//! Pay a settled market's fees to its `fee_recipient`. Permissionless.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::{PmAmmError, VaultError};
use crate::state::Market;

#[derive(Accounts)]
pub struct SweepFees<'info> {
    pub signer: Signer<'info>,

    #[account(has_one = fee_vault @ PmAmmError::InvalidVault)]
    pub market: Box<Account<'info, Market>>,

    #[account(mut)]
    pub fee_vault: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = recipient.owner == market.fee_recipient @ PmAmmError::Unauthorized,
        constraint = recipient.mint == market.collateral_mint @ PmAmmError::InvalidVault,
    )]
    pub recipient: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<SweepFees>) -> Result<()> {
    let market = &ctx.accounts.market;
    require!(market.resolved, PmAmmError::MarketNotResolved);
    require_keys_eq!(market.streamer, Pubkey::default(), VaultError::FeesAreSplit);
    let amount = ctx.accounts.fee_vault.amount;
    require!(amount > 0, PmAmmError::NothingToClaim);
    let id = market.market_id.to_le_bytes();
    let seeds: &[&[&[u8]]] = &[&[Market::SEED, id.as_ref(), &[market.bump]]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.fee_vault.to_account_info(),
                to: ctx.accounts.recipient.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            seeds,
        ),
        amount,
    )
}
