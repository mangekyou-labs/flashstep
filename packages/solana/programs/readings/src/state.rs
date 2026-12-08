use anchor_lang::prelude::*;

pub const MAX_CRANKS: usize = 8;
/// One Sample a slot over a 30 s lookback is about 75; leave room for slow slots' extras.
pub const MAX_SAMPLES: usize = 96;
/// A posted Pyth price counts for a Reading if published within this many seconds of its pin.
pub const PYTH_MAX_SKEW_SECS: i64 = 30;

#[account]
#[derive(InitSpace)]
pub struct GlobalConfig {
    /// The Squads 2-of-3 vault: the only key that changes the allowlist.
    pub authority: Pubkey,
    #[max_len(MAX_CRANKS)]
    pub cranks: Vec<Pubkey>,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, PartialEq, Eq)]
pub struct Sample {
    pub slot: u64,
    pub timestamp: i64,
    /// Lamports per whole token times 1e9 (see `game_day_math::PRICE_SCALE`).
    pub price: u64,
}

/// The Samples of one Reading, in strictly rising slot order. Closed after finalizing to
/// refund its rent; the Reading itself stays, so the same (market, pinned time) never reopens.
#[account]
#[derive(InitSpace)]
pub struct SampleLog {
    pub reading: Pubkey,
    #[max_len(MAX_SAMPLES)]
    pub samples: Vec<Sample>,
    pub bump: u8,
}

/// One Reading per (market, pinned time). Write-once: `finalized` is set once and nothing
/// changes after.
#[account]
#[derive(InitSpace)]
pub struct Reading {
    pub market: Pubkey,
    pub mint: Pubkey,
    pub pinned_at: i64,
    /// The crank key that paid for the accounts; closing the log refunds it.
    pub opened_by: Pubkey,
    pub finalized: bool,
    pub samples_closed: bool,
    /// Samples inside the lookback.
    pub sample_count: u16,
    pub empty_slices: u8,
    pub thin: bool,
    /// Median Sample price (lamports per whole token times 1e9). Zero with no Samples.
    pub median_price: u64,
    pub supply: u64,
    pub decimals: u8,
    pub mint_authority_revoked: bool,
    /// Median x supply, in lamports. `None` when the mint authority isn't revoked.
    pub market_cap_lamports: Option<u64>,
    pub finalized_at: i64,
    /// Pyth SOL/USD posted at the pinned time, stored beside the Reading.
    pub pyth_price: i64,
    pub pyth_exponent: i32,
    pub pyth_publish_time: i64,
    pub bump: u8,
    pub log_bump: u8,
}
