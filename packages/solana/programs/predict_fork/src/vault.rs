//! LP vault state. One shared vault of Liquidity providers' USDC seeds every Stream market.
//!
//! - SPL shares are minted and burned by the vault PDA, and only in `roll_epoch`.
//! - Deposits and withdrawals queue (USDC and shares wait in escrow accounts, outside NAV).
//! - The vault stops seeding at the game day's end; `roll_epoch` (permissionless, failing
//!   while any market is open) executes the queue at plain-USDC NAV.

use anchor_lang::prelude::*;

pub const VAULT_SEED: &[u8] = b"vault_state";
pub const SHARE_MINT_SEED: &[u8] = b"share_mint";
pub const VAULT_USDC_SEED: &[u8] = b"vault_usdc";
pub const QUEUE_USDC_SEED: &[u8] = b"queue_usdc";
pub const SHARE_ESCROW_SEED: &[u8] = b"share_escrow";
pub const ALLOW_SEED: &[u8] = b"allow";
pub const COIN_SEED: &[u8] = b"coin";
pub const VAULT_MARKET_SEED: &[u8] = b"vmkt";
pub const VAULT_YES_SEED: &[u8] = b"vyes";
pub const VAULT_NO_SEED: &[u8] = b"vno";
pub const QDEP_SEED: &[u8] = b"qdep";
pub const QWD_SEED: &[u8] = b"qwd";

/// A game day: 06:00 to 06:00 UTC.
pub const EPOCH_SECS: i64 = 24 * 60 * 60;
/// After the game day ends, anyone may finish the roll once this long has passed even if
/// queue entries remain (they carry to the next roll).
pub const ROLL_GRACE_SECS: i64 = 60 * 60;

#[account]
pub struct Vault {
    /// The Squads 2-of-3: allowlist, TVL cap, opener and product recipient.
    pub authority: Pubkey,
    pub collateral_mint: Pubkey,
    pub share_mint: Pubkey,
    /// Idle USDC: what NAV is made of.
    pub usdc: Pubkey,
    /// Queued deposits wait here, outside NAV.
    pub queue_usdc: Pubkey,
    /// Queued withdrawals' shares wait here.
    pub share_escrow: Pubkey,
    /// The only key that may seed a market (the Streamer-signed `open_market` path later).
    pub opener: Pubkey,
    /// The product's 10% of fees.
    pub product_recipient: Pubkey,
    pub tvl_cap: u64,
    pub allowlist_on: bool,
    pub epoch: u64,
    /// The game day's end: no seeding or queueing from here until `roll_epoch` finishes.
    pub epoch_end_ts: i64,
    /// USDC NAV fixed at the last roll; the 2% seed bound reads it.
    pub epoch_nav: u64,
    pub open_markets: u32,
    /// Sum of seeded principal not yet returned (counts toward the TVL cap).
    pub v0_outstanding: u64,
    pub queued_deposit_total: u64,
    pub queued_withdraw_shares: u64,
    pub pending_deposits: u32,
    pub pending_withdrawals: u32,
    pub bump: u8,
}

impl Vault {
    pub const LEN: usize = 8 + 32 * 8 + 8 + 1 + 8 + 8 + 8 + 4 + 8 + 8 + 8 + 4 + 4 + 1;
}

/// A depositor allowed while the allowlist is on.
#[account]
pub struct Allow {
    pub key: Pubkey,
}
impl Allow {
    pub const LEN: usize = 8 + 32;
}

/// Per-coin headroom: the vault's open V0 on one coin shares a single Liquidity cap at the
/// smallest d.
#[account]
pub struct CoinBook {
    pub coin: Pubkey,
    pub open_markets: u32,
    pub total_v0: u64,
    pub min_cap: u64,
}
impl CoinBook {
    pub const LEN: usize = 8 + 32 + 4 + 8 + 8;
    pub fn math(&self) -> crate::vault_math::CoinBook {
        crate::vault_math::CoinBook {
            open_markets: self.open_markets,
            total_v0: self.total_v0,
            min_cap: self.min_cap,
        }
    }
}

/// The vault's position in one market.
#[account]
pub struct VaultMarket {
    pub market: Pubkey,
    pub coin: Pubkey,
    pub v0: u64,
    /// Principal already returned to idle USDC by `harvest`.
    pub returned: u64,
    /// Who fronted the rent for the accounts that `settle_position` closes.
    pub opener: Pubkey,
    pub closed: bool,
    /// Lamports fronted from the rent pool when a Streamer opened the market (0 otherwise).
    pub rent: u64,
}
impl VaultMarket {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 32 + 1 + 8;
}

#[account]
pub struct QueuedDeposit {
    pub owner: Pubkey,
    pub amount: u64,
}
impl QueuedDeposit {
    pub const LEN: usize = 8 + 32 + 8;
}

#[account]
pub struct QueuedWithdrawal {
    pub owner: Pubkey,
    pub shares: u64,
}
impl QueuedWithdrawal {
    pub const LEN: usize = 8 + 32 + 8;
}

#[event]
pub struct AllowlistChanged {
    pub key: Pubkey,
    pub allowed: bool,
    pub by: Pubkey,
}

#[event]
pub struct VaultConfigChanged {
    pub tvl_cap: u64,
    pub allowlist_on: bool,
    pub opener: Pubkey,
    pub product_recipient: Pubkey,
    pub by: Pubkey,
}

#[event]
pub struct EpochRolled {
    pub epoch: u64,
    pub nav: u64,
    pub total_shares: u64,
    pub next_epoch_end_ts: i64,
}

#[event]
pub struct MarketSeeded {
    pub market: Pubkey,
    pub coin: Pubkey,
    pub v0: u64,
}
