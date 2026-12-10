//! The Readings program: crank-recorded Samples of a coin's own venue and a median Reading.
//! See ADR 0005. Only keys on the `GlobalConfig` crank allowlist write Samples; anyone may
//! finalize a Reading once its time has come.
use anchor_lang::prelude::*;
use game_day_math::{coverage, in_lookback, market_cap_lamports, median};

pub mod state;
pub mod venue;
use state::*;

declare_id!("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");

#[program]
pub mod readings {
    use super::*;

    /// Creates the config. Run it in the same breath as the first deploy: the first caller
    /// names the authority (the Squads vault).
    pub fn initialize_config(ctx: Context<InitializeConfig>, authority: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.authority = authority;
        c.cranks = Vec::new();
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Adds or removes a crank key. Authority only; always emits `CrankChanged`.
    pub fn set_crank(ctx: Context<SetCrank>, key: Pubkey, allowed: bool) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if allowed {
            if !c.cranks.contains(&key) {
                require!(c.cranks.len() < MAX_CRANKS, ReadingsError::TooManyCranks);
                c.cranks.push(key);
            }
        } else {
            c.cranks.retain(|k| *k != key);
        }
        emit!(CrankChanged { key, allowed, by: ctx.accounts.authority.key() });
        Ok(())
    }

    /// Opens the Reading for (market, pinned_at) and its Sample log. Crank only. Fails if the
    /// Reading ever existed, closed log or not.
    pub fn open_reading(ctx: Context<OpenReading>, market: Pubkey, pinned_at: i64) -> Result<()> {
        let r = &mut ctx.accounts.reading;
        r.market = market;
        r.mint = ctx.accounts.mint.key();
        r.pinned_at = pinned_at;
        r.opened_by = ctx.accounts.crank.key();
        r.bump = ctx.bumps.reading;
        r.log_bump = ctx.bumps.log;
        let l = &mut ctx.accounts.log;
        l.reading = r.key();
        l.bump = ctx.bumps.log;
        Ok(())
    }

    /// Records one Sample of the coin's price at this slot. Crank only. A second Sample in the
    /// same (or an earlier) slot, a Sample outside the lookback, one after finalizing, and one
    /// in the graduation gap are all dropped with success, so the other host's copy of the
    /// same transaction is harmless. A venue that isn't the coin's own fails.
    ///
    /// Remaining accounts: none for the curve; `[base_vault, quote_vault]` for the pool.
    pub fn record_sample(ctx: Context<RecordSample>) -> Result<()> {
        let clock = Clock::get()?;
        let r = &ctx.accounts.reading;
        let log = &mut ctx.accounts.log;
        if r.finalized || !in_lookback(clock.unix_timestamp, r.pinned_at) {
            return Ok(());
        }
        if log.samples.last().is_some_and(|s| s.slot >= clock.slot) || log.samples.len() >= MAX_SAMPLES {
            return Ok(());
        }
        let decimals = venue::parse_mint(&ctx.accounts.mint.try_borrow_data()?)
            .ok_or(ReadingsError::BadMint)?
            .decimals;
        let v = &ctx.accounts.venue;
        let price = if v.key() == venue::curve_address(&r.mint) {
            require_keys_eq!(*v.owner, venue::PUMP_PROGRAM, ReadingsError::NotCanonicalVenue);
            match venue::parse_curve(&v.try_borrow_data()?, decimals).ok_or(ReadingsError::BadVenue)? {
                venue::Curve::Live(p) => p,
                venue::Curve::Complete => return Ok(()), // the gap: nothing to record
            }
        } else if v.key() == venue::canonical_pool_address(&r.mint) {
            require_keys_eq!(*v.owner, venue::PUMP_AMM_PROGRAM, ReadingsError::NotCanonicalVenue);
            let pool = venue::parse_pool(&v.try_borrow_data()?).ok_or(ReadingsError::BadVenue)?;
            require!(
                pool.base_mint == r.mint && pool.quote_mint == venue::WSOL_MINT && !pool.mayhem,
                ReadingsError::BadVenue
            );
            let (bv, qv) = match ctx.remaining_accounts {
                [b, q] => (b, q),
                _ => return err!(ReadingsError::BadVenue),
            };
            require_keys_eq!(bv.key(), pool.base_vault, ReadingsError::BadVenue);
            require_keys_eq!(qv.key(), pool.quote_vault, ReadingsError::BadVenue);
            let base = venue::token_amount(&bv.try_borrow_data()?).ok_or(ReadingsError::BadVenue)?;
            let quote = venue::token_amount(&qv.try_borrow_data()?).ok_or(ReadingsError::BadVenue)?;
            venue::pool_price(&pool, base, quote, decimals).ok_or(ReadingsError::BadVenue)?
        } else {
            return err!(ReadingsError::NotCanonicalVenue);
        };
        log.samples.push(Sample { slot: clock.slot, timestamp: clock.unix_timestamp, price });
        Ok(())
    }

    /// Fixes the Reading: the median of the Samples in `[T - 30 s, T]`, the thin flag, the
    /// supply and market cap, and the Pyth SOL/USD posted at T. Permissionless once the
    /// pinned time has passed; write-once.
    pub fn finalize_reading(ctx: Context<FinalizeReading>) -> Result<()> {
        let clock = Clock::get()?;
        let r = &mut ctx.accounts.reading;
        require!(!r.finalized, ReadingsError::AlreadyFinalized);
        require!(clock.unix_timestamp >= r.pinned_at, ReadingsError::TooEarly);

        let pyth_acc = &ctx.accounts.pyth;
        require_keys_eq!(*pyth_acc.owner, venue::PYTH_RECEIVER, ReadingsError::BadPyth);
        let pyth = venue::parse_pyth_sol_usd(&pyth_acc.try_borrow_data()?).ok_or(ReadingsError::BadPyth)?;
        require!(
            (pyth.publish_time - r.pinned_at).abs() <= PYTH_MAX_SKEW_SECS,
            ReadingsError::StalePyth
        );
        let mint = venue::parse_mint(&ctx.accounts.mint.try_borrow_data()?).ok_or(ReadingsError::BadMint)?;

        let in_window: Vec<&Sample> =
            ctx.accounts.log.samples.iter().filter(|s| in_lookback(s.timestamp, r.pinned_at)).collect();
        let ts: Vec<i64> = in_window.iter().map(|s| s.timestamp).collect();
        let prices: Vec<u64> = in_window.iter().map(|s| s.price).collect();
        let cov = coverage(&ts, r.pinned_at);
        let med = median(&prices);

        r.sample_count = cov.count as u16;
        r.empty_slices = cov.empty_slices;
        r.thin = cov.thin;
        r.median_price = med.unwrap_or(0);
        r.supply = mint.supply;
        r.decimals = mint.decimals;
        r.mint_authority_revoked = mint.authority_revoked;
        r.market_cap_lamports = match (med, mint.authority_revoked) {
            (Some(p), true) => market_cap_lamports(p, mint.supply, mint.decimals),
            _ => None,
        };
        r.finalized_at = clock.unix_timestamp;
        r.pyth_price = pyth.price;
        r.pyth_exponent = pyth.exponent;
        r.pyth_publish_time = pyth.publish_time;
        r.finalized = true;
        emit!(ReadingFinalized {
            reading: r.key(),
            market: r.market,
            median_price: r.median_price,
            sample_count: r.sample_count,
            thin: r.thin,
        });
        Ok(())
    }

    /// Closes the Sample log of a finalized Reading, refunding its rent to whoever opened it.
    /// Crank only. The Reading stays, so it can't be reopened with other Samples.
    pub fn close_samples(ctx: Context<CloseSamples>) -> Result<()> {
        ctx.accounts.reading.samples_closed = true;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + GlobalConfig::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, GlobalConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetCrank<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = authority @ ReadingsError::NotAuthority)]
    pub config: Account<'info, GlobalConfig>,
}

#[derive(Accounts)]
#[instruction(market: Pubkey, pinned_at: i64)]
pub struct OpenReading<'info> {
    #[account(mut, constraint = config.cranks.contains(&crank.key()) @ ReadingsError::NotCrank)]
    pub crank: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, GlobalConfig>,
    /// CHECK: the coin's mint, bound into the Reading; its data is read by `record_sample`.
    pub mint: UncheckedAccount<'info>,
    #[account(
        init, payer = crank, space = 8 + Reading::INIT_SPACE,
        seeds = [b"reading", market.as_ref(), &pinned_at.to_le_bytes()], bump
    )]
    pub reading: Account<'info, Reading>,
    #[account(init, payer = crank, space = 8 + SampleLog::INIT_SPACE, seeds = [b"samples", reading.key().as_ref()], bump)]
    pub log: Account<'info, SampleLog>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordSample<'info> {
    #[account(constraint = config.cranks.contains(&crank.key()) @ ReadingsError::NotCrank)]
    pub crank: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, GlobalConfig>,
    #[account(seeds = [b"reading", reading.market.as_ref(), &reading.pinned_at.to_le_bytes()], bump = reading.bump)]
    pub reading: Account<'info, Reading>,
    #[account(mut, seeds = [b"samples", reading.key().as_ref()], bump = reading.log_bump)]
    pub log: Account<'info, SampleLog>,
    /// CHECK: must equal the reading's mint; parsed for decimals.
    #[account(address = reading.mint)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: must be the mint's bonding curve or canonical pool; checked in the handler.
    pub venue: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct FinalizeReading<'info> {
    #[account(mut, seeds = [b"reading", reading.market.as_ref(), &reading.pinned_at.to_le_bytes()], bump = reading.bump)]
    pub reading: Account<'info, Reading>,
    #[account(seeds = [b"samples", reading.key().as_ref()], bump = reading.log_bump)]
    pub log: Account<'info, SampleLog>,
    /// CHECK: must equal the reading's mint.
    #[account(address = reading.mint)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: a Pyth receiver `PriceUpdateV2`; owner, feed and verification checked in the handler.
    pub pyth: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseSamples<'info> {
    #[account(constraint = config.cranks.contains(&crank.key()) @ ReadingsError::NotCrank)]
    pub crank: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, GlobalConfig>,
    #[account(
        mut, seeds = [b"reading", reading.market.as_ref(), &reading.pinned_at.to_le_bytes()], bump = reading.bump,
        constraint = reading.finalized @ ReadingsError::NotFinalized,
        constraint = !reading.samples_closed @ ReadingsError::AlreadyClosed
    )]
    pub reading: Account<'info, Reading>,
    #[account(mut, close = opener, seeds = [b"samples", reading.key().as_ref()], bump = reading.log_bump)]
    pub log: Account<'info, SampleLog>,
    /// CHECK: receives the refund; must be who opened the Reading.
    #[account(mut, address = reading.opened_by)]
    pub opener: UncheckedAccount<'info>,
}

#[event]
pub struct CrankChanged {
    pub key: Pubkey,
    pub allowed: bool,
    pub by: Pubkey,
}

#[event]
pub struct ReadingFinalized {
    pub reading: Pubkey,
    pub market: Pubkey,
    pub median_price: u64,
    pub sample_count: u16,
    pub thin: bool,
}

#[error_code]
pub enum ReadingsError {
    #[msg("Signer is not the config authority")]
    NotAuthority,
    #[msg("Signer is not on the crank allowlist")]
    NotCrank,
    #[msg("Crank allowlist is full")]
    TooManyCranks,
    #[msg("Venue is not this coin's bonding curve or canonical PumpSwap pool")]
    NotCanonicalVenue,
    #[msg("Venue account is malformed, has the wrong vaults, or is a coin that gets no market")]
    BadVenue,
    #[msg("Mint account is malformed")]
    BadMint,
    #[msg("Not a fully verified Pyth SOL/USD price update")]
    BadPyth,
    #[msg("Pyth price was not published near the pinned time")]
    StalePyth,
    #[msg("Reading is already finalized")]
    AlreadyFinalized,
    #[msg("Pinned time has not come yet")]
    TooEarly,
    #[msg("Reading is not finalized")]
    NotFinalized,
    #[msg("Sample log already closed")]
    AlreadyClosed,
}
