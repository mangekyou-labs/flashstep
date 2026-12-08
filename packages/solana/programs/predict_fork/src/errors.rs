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
}
