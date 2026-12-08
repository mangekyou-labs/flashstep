//! Expired: nobody settled within 24 hours of the end Reading, so anyone may call Split.
//! Every share then pays 50 cents.

use anchor_lang::prelude::*;

use crate::accrual;
use crate::errors::PmAmmError;
use crate::instructions::settle::EXPIRY_SECS;
use crate::state::{Market, Outcome};

#[derive(Accounts)]
pub struct CallSplit<'info> {
    pub signer: Signer<'info>,

    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
}

pub fn handler(ctx: Context<CallSplit>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    require!(!market.resolved, PmAmmError::MarketAlreadyResolved);
    require!(
        now >= market.end_pinned_at.saturating_add(EXPIRY_SECS),
        PmAmmError::NotExpired
    );
    accrual::accrue_first(market, now)?;
    market.resolved = true;
    market.set_outcome(Outcome::Split);
    market.settled_at = now;
    msg!("Market {} expired: Split", market.market_id);
    Ok(())
}
