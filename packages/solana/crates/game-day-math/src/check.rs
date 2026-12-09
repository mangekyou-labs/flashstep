//! The Check: recompute a Reading from its Samples and compare with what was reported.
//! The program, the Crank and the browser (as wasm) all use this crate's `median` and `coverage`.

use crate::{coverage, in_lookback, median};

/// What a Reading account claims.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Claimed {
    pub sample_count: u16,
    pub empty_slices: u8,
    pub thin: bool,
    pub median_price: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mismatch {
    Median,
    SampleCount,
    EmptySlices,
    Thin,
}

/// Recompute a Reading from `(timestamp, price)` Samples pinned at `pinned_at`.
pub fn recompute(samples: &[(i64, u64)], pinned_at: i64) -> Claimed {
    let ts: Vec<i64> = samples.iter().map(|s| s.0).collect();
    let prices: Vec<u64> = samples.iter().filter(|s| in_lookback(s.0, pinned_at)).map(|s| s.1).collect();
    let c = coverage(&ts, pinned_at);
    Claimed { sample_count: c.count as u16, empty_slices: c.empty_slices, thin: c.thin, median_price: median(&prices).unwrap_or(0) }
}

pub fn check_reading(samples: &[(i64, u64)], pinned_at: i64, claimed: &Claimed) -> Result<(), Mismatch> {
    let r = recompute(samples, pinned_at);
    if r.median_price != claimed.median_price {
        Err(Mismatch::Median)
    } else if r.sample_count != claimed.sample_count {
        Err(Mismatch::SampleCount)
    } else if r.empty_slices != claimed.empty_slices {
        Err(Mismatch::EmptySlices)
    } else if r.thin != claimed.thin {
        Err(Mismatch::Thin)
    } else {
        Ok(())
    }
}

/// Mock USDC paid per share on a Split is 0.5. Shares and Demo USDC both have 6 decimals,
/// so the amount in base units is half the shares in base units, rounded down.
pub fn topup_units(shares_units: u64) -> u64 {
    shares_units / 2
}

#[cfg(test)]
mod tests {
    use super::*;

    fn samples(t: i64, price: u64) -> Vec<(i64, u64)> {
        (t - 30..=t).map(|ts| (ts, price + (ts % 3) as u64)).collect()
    }

    #[test]
    fn honest_report_passes() {
        let s = samples(1_000, 100); // prices 100,101,102 cycle over 31 samples
        let c = recompute(&s, 1_000);
        assert_eq!((c.sample_count, c.empty_slices, c.thin), (31, 0, false));
        assert_eq!(c.median_price, 101);
        assert_eq!(check_reading(&s, 1_000, &c), Ok(()));
    }

    #[test]
    fn tampered_median_or_thinness_is_caught() {
        let s = samples(1_000, 100);
        let good = recompute(&s, 1_000);
        assert_eq!(check_reading(&s, 1_000, &Claimed { median_price: 150, ..good }), Err(Mismatch::Median));
        assert_eq!(check_reading(&s, 1_000, &Claimed { thin: true, ..good }), Err(Mismatch::Thin));
        assert_eq!(check_reading(&s, 1_000, &Claimed { sample_count: 20, ..good }), Err(Mismatch::SampleCount));
    }

    #[test]
    fn samples_outside_the_lookback_do_not_move_the_median() {
        let mut s = samples(1_000, 100);
        s.push((900, 1));
        s.push((1_001, 1));
        assert_eq!(recompute(&s, 1_000).median_price, 101);
    }

    #[test]
    fn topup_is_half_a_mock_usdc_a_share() {
        assert_eq!(topup_units(10_000_000), 5_000_000); // 10 shares -> 5 USDC
        assert_eq!(topup_units(3), 1);
    }
}
