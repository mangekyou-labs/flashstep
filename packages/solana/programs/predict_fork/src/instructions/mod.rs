//! Instruction handlers for the Predict fork.

// Every module exports a `handler`, so the glob re-exports below (needed for the
// `#[derive(Accounts)]` structs and their generated client modules) collide on that name.
// `lib.rs` calls each handler by its full path.
#![allow(ambiguous_glob_reexports)]

pub mod accrue;
pub mod claim_lp_residuals;
pub mod claim_winnings;
pub mod deposit_liquidity;
pub mod initialize_market;
pub mod open_market;
pub mod redeem_pair;
pub mod settle;
pub mod split;
pub mod streamer_admin;
pub mod suggest_l_zero;
pub mod sweep_fees;
pub mod swap;
pub mod vault_admin;
pub mod vault_epoch;
pub mod vault_market;
pub mod vault_queue;
pub mod withdraw_liquidity;

pub use accrue::*;
pub use claim_lp_residuals::*;
pub use claim_winnings::*;
pub use deposit_liquidity::*;
pub use initialize_market::*;
pub use open_market::*;
pub use redeem_pair::*;
pub use settle::*;
pub use split::*;
pub use streamer_admin::*;
pub use suggest_l_zero::*;
pub use sweep_fees::*;
pub use swap::*;
pub use vault_admin::*;
pub use vault_epoch::*;
pub use vault_market::*;
pub use vault_queue::*;
pub use withdraw_liquidity::*;
