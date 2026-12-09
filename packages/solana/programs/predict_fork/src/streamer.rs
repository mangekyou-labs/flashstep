//! Streamer registry and the Template rules a Streamer-signed `open_market` must meet.
//!
//! A `Streamer` PDA links one wallet to one Stream and its coin's mint. Only the registry
//! authority (the vault's Squads 2-of-3) sets `verified`. The Streamer picks the moment and
//! one menu choice; everything else (window, threshold, price band, V0) is fixed here or
//! read from a finalized Reading, so opening decides nothing.

use anchor_lang::prelude::*;

pub const STREAMER_SEED: &[u8] = b"streamer";
pub const RENT_POOL_SEED: &[u8] = b"rent_pool";

/// Seconds after the start Reading's pin within which a market may still open. The Crank
/// (or a slow Streamer) can delay an opening this long, no longer.
pub const MAX_OPEN_DELAY_SECS: i64 = 600;
/// Rounding a threshold to two significant figures moves it by at most 5%.
pub const THRESHOLD_TOLERANCE_BPS: u128 = 500;

/// The menu: no side, threshold or price is ever a Streamer's input.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Menu {
    UpDown5,
    UpDown15,
    Pair20Low,
    Pair20High,
    Pair50Low,
    Pair50High,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Leg {
    Single,
    Low,
    High,
}

impl Menu {
    pub fn leg(self) -> Leg {
        match self {
            Menu::UpDown5 | Menu::UpDown15 => Leg::Single,
            Menu::Pair20Low | Menu::Pair50Low => Leg::Low,
            Menu::Pair20High | Menu::Pair50High => Leg::High,
        }
    }
    /// The Reading's end minus start, in seconds (the trading window plus the 30 s lookback).
    pub fn window_secs(self) -> i64 {
        match self {
            Menu::UpDown5 => 5 * 60 + 30,
            Menu::UpDown15 => 15 * 60 + 30,
            _ => 3600 + 30,
        }
    }
    /// Threshold as basis points of the opening market cap; `None` for Up or down.
    pub fn threshold_bps(self) -> Option<u32> {
        match self {
            Menu::UpDown5 | Menu::UpDown15 => None,
            Menu::Pair20Low => Some(8_000),
            Menu::Pair20High => Some(12_000),
            Menu::Pair50Low => Some(5_000),
            Menu::Pair50High => Some(20_000),
        }
    }
    /// The partner leg that must sit beside this one in the same transaction.
    pub fn partner(self) -> Option<Menu> {
        match self {
            Menu::Pair20Low => Some(Menu::Pair20High),
            Menu::Pair20High => Some(Menu::Pair20Low),
            Menu::Pair50Low => Some(Menu::Pair50High),
            Menu::Pair50High => Some(Menu::Pair50Low),
            _ => None,
        }
    }
    /// Distance d in bps, for the Liquidity cap (Up or down is 5%).
    pub fn distance_bps(self) -> u32 {
        self.threshold_bps()
            .map(game_day_math::above_cap::distance_bps)
            .unwrap_or(500)
    }
}

/// Is `threshold` within rounding of `cap * bps / 10000`?
pub fn threshold_matches(cap: u64, bps: u32, threshold: u64) -> bool {
    let want = cap as u128 * bps as u128 / 10_000;
    if want == 0 || threshold == 0 {
        return false;
    }
    let diff = want.abs_diff(threshold as u128);
    diff * 10_000 <= want * THRESHOLD_TOLERANCE_BPS
}

#[account]
pub struct Streamer {
    pub wallet: Pubkey,
    /// The linked Stream's id (32 bytes: a hash or padded id, set by the registry).
    pub stream_id: [u8; 32],
    /// The Stream's coin. Markets open only on this mint.
    pub mint: Pubkey,
    /// Set only by the registry authority.
    pub verified: bool,
    /// The coin's quote reserve Q in micro-USDC, for the Liquidity cap. The registry
    /// authority or the vault's opener key refreshes it.
    pub quote_usdc: u64,
    pub updown_market: Pubkey,
    pub updown_busy_until: i64,
    pub pair_low: Pubkey,
    pub pair_high: Pubkey,
    pub pair_busy_until: i64,
    pub bump: u8,
}
impl Streamer {
    pub const LEN: usize = 8 + 32 + 32 + 32 + 1 + 8 + 32 + 8 + 32 + 32 + 8 + 1;
}

#[account]
pub struct RentPool {
    pub bump: u8,
    pub advanced: u64,
    pub refunded: u64,
}
impl RentPool {
    pub const LEN: usize = 8 + 1 + 8 + 8;
}

#[event]
pub struct StreamerSet {
    pub wallet: Pubkey,
    pub mint: Pubkey,
    pub verified: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn threshold_within_two_sig_fig_rounding() {
        // cap 1.0e12 lamports, -20%: 8.0e11 exactly, and 2-sig-fig neighbours pass.
        assert!(threshold_matches(1_000_000_000_000, 8_000, 800_000_000_000));
        assert!(threshold_matches(1_040_000_000_000, 8_000, 830_000_000_000));
        assert!(!threshold_matches(1_000_000_000_000, 8_000, 900_000_000_000));
        assert!(!threshold_matches(1_000_000_000_000, 8_000, 0));
    }

    #[test]
    fn pairs_partner_each_other() {
        for m in [Menu::Pair20Low, Menu::Pair20High, Menu::Pair50Low, Menu::Pair50High] {
            assert_eq!(m.partner().unwrap().partner().unwrap(), m);
        }
        assert_eq!(Menu::UpDown5.partner(), None);
        assert_eq!(Menu::Pair50High.distance_bps(), 10_000);
    }
}

/// Minimal reader for the instructions sysvar (the transaction's top-level instructions),
/// so the program needs no extra dependency.
pub mod tx_ixs {
    use anchor_lang::prelude::*;

    pub const SYSVAR_ID: Pubkey = pubkey!("Sysvar1nstructions1111111111111111111111111");

    pub struct TxIx {
        pub program_id: Pubkey,
        pub first_account: Option<Pubkey>,
        pub data: Vec<u8>,
    }

    fn u16_at(d: &[u8], at: usize) -> Option<usize> {
        Some(u16::from_le_bytes(d.get(at..at + 2)?.try_into().ok()?) as usize)
    }

    /// Index of the instruction being executed.
    pub fn current_index(d: &[u8]) -> Option<usize> {
        u16_at(d, d.len().checked_sub(2)?)
    }

    /// The instruction at `idx`, or `None` if out of range.
    pub fn at(d: &[u8], idx: usize) -> Option<TxIx> {
        let n = u16_at(d, 0)?;
        if idx >= n {
            return None;
        }
        let mut p = u16_at(d, 2 + 2 * idx)?;
        let n_acc = u16_at(d, p)?;
        p += 2;
        let first_account = if n_acc > 0 {
            Some(Pubkey::new_from_array(d.get(p + 1..p + 33)?.try_into().ok()?))
        } else {
            None
        };
        p += n_acc * 33;
        let program_id = Pubkey::new_from_array(d.get(p..p + 32)?.try_into().ok()?);
        p += 32;
        let len = u16_at(d, p)?;
        p += 2;
        Some(TxIx { program_id, first_account, data: d.get(p..p + len)?.to_vec() })
    }
}
