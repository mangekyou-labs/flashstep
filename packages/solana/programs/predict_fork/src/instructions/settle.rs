//! Settle a market from the Readings program. Permissionless: no key reports a result.
//!
//! Reads only two accounts of the Readings program (the start and end Reading). Each must be
//! the Reading PDA for this market's `reading_market` at the pinned time the market names,
//! and finalized. Anyone can finalize a Reading once its time has come, so the Crank can
//! delay a settlement but never decide it.

use anchor_lang::prelude::*;
use readings::state::Reading;

use crate::accrual;
use crate::errors::PmAmmError;
use crate::settlement::{outcome_from_readings, ReadingFacts};
use crate::state::Market;

/// Anyone may call `split` this long after the end Reading's pinned time.
pub const EXPIRY_SECS: i64 = 24 * 60 * 60;

#[derive(Accounts)]
pub struct Settle<'info> {
    pub signer: Signer<'info>,

    #[account(mut)]
    pub market: Box<Account<'info, Market>>,

    /// Owned by the Readings program; anything else fails Anchor's owner check.
    pub start_reading: Account<'info, Reading>,
    pub end_reading: Account<'info, Reading>,
}

/// The Reading must be this market's, at this pinned time, and finalized.
fn facts(reading: &Account<Reading>, market: &Market, pinned_at: i64) -> Result<ReadingFacts> {
    require_keys_eq!(
        reading.market,
        market.reading_market,
        PmAmmError::WrongReading
    );
    require_eq!(reading.pinned_at, pinned_at, PmAmmError::WrongReading);
    // The PDA check ties the account to the Readings program's own derivation, so a copy
    // of the bytes under another address can't stand in.
    let expected = Pubkey::create_program_address(
        &[
            b"reading",
            reading.market.as_ref(),
            &reading.pinned_at.to_le_bytes(),
            &[reading.bump],
        ],
        &readings::ID,
    )
    .map_err(|_| error!(PmAmmError::WrongReading))?;
    require_keys_eq!(reading.key(), expected, PmAmmError::WrongReading);
    require!(reading.finalized, PmAmmError::ReadingNotFinalized);
    Ok(ReadingFacts {
        thin: reading.thin,
        median_price: reading.median_price,
        market_cap_lamports: reading.market_cap_lamports,
    })
}

pub fn handler(ctx: Context<Settle>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    require!(!market.resolved, PmAmmError::MarketAlreadyResolved);
    require!(now >= market.end_pinned_at, PmAmmError::TooEarlyToSettle);

    let start = facts(&ctx.accounts.start_reading, market, market.start_pinned_at)?;
    let end = facts(&ctx.accounts.end_reading, market, market.end_pinned_at)?;
    let outcome = outcome_from_readings(market.get_template(), start, end);

    // Final accrual releases all remaining reserves to LPs.
    accrual::accrue_first(market, now)?;
    market.resolved = true;
    market.set_outcome(outcome);
    market.settled_at = now;
    msg!("Market {} settled: {:?}", market.market_id, outcome);
    Ok(())
}
