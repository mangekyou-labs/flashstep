//! Error codes for pm-AMM program.

use anchor_lang::prelude::*;

#[error_code]
pub enum PmAmmError {
    #[msg("Market already resolved")]
    MarketAlreadyResolved,
    #[msg("Market not yet resolved")]
    MarketNotResolved,
    #[msg("Market has expired")]
    MarketExpired,
    #[msg("Market has not expired yet")]
    MarketNotExpired,
    #[msg("Insufficient liquidity or balance")]
    InsufficientLiquidity,
    #[msg("Swap output below minimum")]
    InsufficientOutput,
    #[msg("Insufficient user token balance")]
    InsufficientBalance,
    #[msg("Slippage tolerance exceeded")]
    SlippageExceeded,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Invalid price: must be in (0, 1)")]
    InvalidPrice,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("No residuals to claim")]
    NoResidualsToClaim,
    #[msg("Invalid duration")]
    InvalidDuration,
    #[msg("Invalid budget or amount")]
    InvalidBudget,
    #[msg("Invalid winning mint: does not match resolved side")]
    InvalidWinningMint,
    #[msg("Insufficient vault balance")]
    InsufficientVault,
    #[msg("Invalid name: must be 1-64 bytes")]
    InvalidName,
    #[msg("Market account does not match the one stored on the vault")]
    InvalidMarket,
    #[msg("Market vault token account does not match market.vault")]
    InvalidVault,
    // ----- Fork -----
    #[msg("Market is not open yet")]
    MarketNotOpen,
    #[msg("The Cutoff has passed: trading is closed")]
    CutoffPassed,
    #[msg("Window is invalid: open time, Cutoff and Reading times must be ordered")]
    InvalidWindow,
    #[msg("Fee above the per-market maximum")]
    FeeTooHigh,
    #[msg("Reading account is not the one this market names")]
    WrongReading,
    #[msg("Reading is not finalized yet")]
    ReadingNotFinalized,
    #[msg("Too early: the end Reading has not been pinned yet")]
    TooEarlyToSettle,
    #[msg("Split can be called only 24 hours after the end Reading")]
    NotExpired,
    #[msg("Nothing to pay: the claim rounds to zero")]
    NothingToClaim,
    // ----- LP vault -----
    #[msg("Only the vault authority can do this")]
    NotAuthority,
    #[msg("Only the vault's opener can seed a market")]
    NotOpener,
    #[msg("The depositor is not on the allowlist")]
    NotAllowlisted,
    #[msg("The deposit would take the vault past its TVL cap")]
    TvlCapExceeded,
    #[msg("The game day has ended: the vault queues no new actions and seeds no market")]
    GameDayEnded,
    #[msg("The game day has not ended yet")]
    GameDayNotEnded,
    #[msg("A market is still open: shares move only when none is")]
    MarketsOpen,
    #[msg("Not enough liquidity: V0 is below the floor")]
    NotEnoughLiquidity,
    #[msg("This market is not set up for the vault (fee recipient, split or state)")]
    BadMarketForVault,
    #[msg("Queue entries are still waiting and the grace period has not passed")]
    QueueNotEmpty,
    #[msg("Bad queue entry in the batch")]
    BadQueueEntry,
    #[msg("This market's fees are split: use sweep_fees_split")]
    FeesAreSplit,
    #[msg("Nothing to harvest")]
    NothingToHarvest,
    #[msg("The vault position is already closed")]
    PositionClosed,
    #[msg("Amount must be above zero")]
    ZeroAmount,
    // ----- Streamer-signed markets -----
    #[msg("The Streamer is not verified")]
    NotVerified,
    #[msg("The rent pool cannot cover this opening")]
    RentPoolEmpty,
    #[msg("A rent advance must be followed by this Streamer's open_market")]
    RentNotSpent,
    #[msg("The vault position is not closed yet")]
    PositionNotClosed,
    #[msg("This market was not opened by a Streamer")]
    NotStreamerOpened,
    #[msg("The market is not on this Streamer's coin")]
    WrongMint,
    #[msg("The menu choice does not fit the terms")]
    BadMenu,
    #[msg("The Streamer already has a market of this kind running")]
    StreamBusy,
    #[msg("A pair opens both sides in one transaction or neither")]
    PairIncomplete,
    #[msg("Too early or too late to open on this Reading")]
    OpenWindow,
}

/// The vault's errors live in the same enum (Anchor allows one error enum per program).
pub use PmAmmError as VaultError;
