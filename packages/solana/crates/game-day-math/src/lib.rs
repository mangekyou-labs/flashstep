//! Pure maths for the Solana game day: no Solana or Anchor dependency, so the program,
//! the Crank and the browser Check can share it.
//!
//! Prices are SOL (in lamports) per whole token, scaled by [`PRICE_SCALE`] so a sub-lamport
//! price keeps precision. A Reading is the median of the Samples in its lookback.

pub mod above_cap;
pub mod check;

/// Share price in cents for a chance expressed as parts per 10_000, rounded to the nearest cent.
pub fn cents_from_bps(bps: u32) -> u32 {
    (bps.min(10_000) + 50) / 100
}

/// Fixed-point scale of a Sample price: lamports per whole token times 1e9.
pub const PRICE_SCALE: u128 = 1_000_000_000;
/// The lookback a Reading takes its Samples from: `[T - 30 s, T]`.
pub const LOOKBACK_SECS: i64 = 30;
/// Width of one coverage slice.
pub const SLICE_SECS: i64 = 5;
/// Number of slices in the lookback.
pub const SLICES: usize = (LOOKBACK_SECS / SLICE_SECS) as usize;
/// Fewer Samples than this makes a Reading thin.
pub const MIN_SAMPLES: usize = 20;

/// Price of one whole token from a venue's effective quote reserve (lamports) and base
/// reserve (base units). `None` when the base reserve is empty or the price overflows.
pub fn price_from_reserves(quote_lamports: u128, base_units: u128, decimals: u8) -> Option<u64> {
    if base_units == 0 {
        return None;
    }
    let whole = 10u128.checked_pow(u32::from(decimals))?;
    let num = quote_lamports.checked_mul(whole)?.checked_mul(PRICE_SCALE)?;
    u64::try_from(num / base_units).ok()
}

/// Median of the prices. An even count takes the floor of the mean of the two middle
/// values. `None` for no prices. Order of input does not matter.
pub fn median(prices: &[u64]) -> Option<u64> {
    if prices.is_empty() {
        return None;
    }
    let mut v = prices.to_vec();
    v.sort_unstable();
    let n = v.len();
    if n % 2 == 1 {
        Some(v[n / 2])
    } else {
        let (a, b) = (v[n / 2 - 1], v[n / 2]);
        // floor((a + b) / 2) without overflow
        Some(a / 2 + b / 2 + (a % 2 + b % 2) / 2)
    }
}

/// How well the Samples cover a lookback.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Coverage {
    /// Samples inside `[pinned_at - 30, pinned_at]`.
    pub count: usize,
    /// Number of 5-second slices with no Sample.
    pub empty_slices: u8,
    /// Fewer than [`MIN_SAMPLES`] Samples or any empty slice.
    pub thin: bool,
}

/// Whether a timestamp lies inside the lookback of a Reading pinned at `pinned_at`.
pub fn in_lookback(ts: i64, pinned_at: i64) -> bool {
    ts >= pinned_at - LOOKBACK_SECS && ts <= pinned_at
}

/// Slice index of a timestamp already known to be in the lookback. `pinned_at` itself
/// falls in the last slice.
pub fn slice_of(ts: i64, pinned_at: i64) -> usize {
    (((ts - (pinned_at - LOOKBACK_SECS)) / SLICE_SECS) as usize).min(SLICES - 1)
}

/// Coverage of the Sample timestamps (timestamps outside the lookback are ignored).
pub fn coverage(timestamps: &[i64], pinned_at: i64) -> Coverage {
    let mut seen = [false; SLICES];
    let mut count = 0;
    for &ts in timestamps.iter().filter(|&&t| in_lookback(t, pinned_at)) {
        seen[slice_of(ts, pinned_at)] = true;
        count += 1;
    }
    let empty = seen.iter().filter(|s| !**s).count() as u8;
    Coverage { count, empty_slices: empty, thin: count < MIN_SAMPLES || empty > 0 }
}

/// Market cap in lamports: price (scaled) times the supply in base units, per whole token.
/// `None` on overflow.
pub fn market_cap_lamports(price: u64, supply_units: u64, decimals: u8) -> Option<u64> {
    let whole = 10u128.checked_pow(u32::from(decimals))?;
    let denom = whole.checked_mul(PRICE_SCALE)?;
    let cap = u128::from(price).checked_mul(u128::from(supply_units))? / denom;
    u64::try_from(cap).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn rounds_to_nearest_cent() {
        assert_eq!(cents_from_bps(0), 0);
        assert_eq!(cents_from_bps(4_149), 41);
        assert_eq!(cents_from_bps(4_150), 42);
        assert_eq!(cents_from_bps(10_000), 100);
        assert_eq!(cents_from_bps(99_999), 100);
    }

    #[test]
    fn median_worked_examples() {
        assert_eq!(median(&[]), None);
        assert_eq!(median(&[7]), Some(7));
        assert_eq!(median(&[9, 1, 5]), Some(5));
        assert_eq!(median(&[1, 2, 3, 10]), Some(2)); // (2+3)/2 floored
        assert_eq!(median(&[u64::MAX, u64::MAX]), Some(u64::MAX));
        assert_eq!(median(&[u64::MAX - 1, u64::MAX]), Some(u64::MAX - 1));
    }

    #[test]
    fn coverage_worked_examples() {
        let t = 1_000;
        // one sample per second across the 30 s lookback: 31 samples, every slice hit
        let full: Vec<i64> = (t - 30..=t).collect();
        assert_eq!(coverage(&full, t), Coverage { count: 31, empty_slices: 0, thin: false });
        // exactly 20 samples all in the first 20 s: last two slices empty
        let early: Vec<i64> = (t - 30..t - 10).collect();
        let c = coverage(&early, t);
        assert_eq!((c.count, c.empty_slices, c.thin), (20, 2, true));
        // 19 samples spread over all slices: too few
        let few: Vec<i64> = (0..19).map(|i| t - 30 + i * 30 / 18).collect();
        let c = coverage(&few, t);
        assert_eq!((c.count, c.empty_slices, c.thin), (19, 0, true));
        // outside the lookback ignored; pinned_at is in the last slice
        let c = coverage(&[t - 31, t + 1, t], t);
        assert_eq!((c.count, c.empty_slices), (1, 5));
        assert_eq!(slice_of(t, t), 5);
        assert_eq!(slice_of(t - 30, t), 0);
        assert_eq!(slice_of(t - 26, t), 0);
        assert_eq!(slice_of(t - 25, t), 1);
    }

    #[test]
    fn price_and_market_cap_worked_example() {
        // Pump.fun launch reserves: 30 SOL virtual quote, 1.073e15 base units, 6 decimals.
        let p = price_from_reserves(30_000_000_000, 1_073_000_000_000_000, 6).unwrap();
        // 30e9 lamports / 1.073e9 tokens = 27.958993476 lamports per token, times 1e9
        assert_eq!(p, 27_958_993_476);
        // 1B tokens at that price is the curve's own quote scaled by supply / virtual tokens:
        // 30e9 * 1e15 / 1.073e15 = 27_958_993_476 lamports (about 27.96 SOL)
        assert_eq!(market_cap_lamports(p, 1_000_000_000_000_000, 6), Some(27_958_993_476));
        assert_eq!(price_from_reserves(1, 0, 6), None);
    }

    proptest! {
        #[test]
        fn median_is_within_min_and_max(v in prop::collection::vec(any::<u64>(), 1..60)) {
            let m = median(&v).unwrap();
            prop_assert!(m >= *v.iter().min().unwrap() && m <= *v.iter().max().unwrap());
        }

        #[test]
        fn median_ignores_order(v in prop::collection::vec(any::<u64>(), 1..60), seed in any::<u64>()) {
            let mut w = v.clone();
            // deterministic shuffle: rotate and reverse by seed
            let k = (seed as usize) % w.len();
            w.rotate_left(k);
            if seed % 2 == 0 { w.reverse(); }
            prop_assert_eq!(median(&v), median(&w));
        }

        #[test]
        fn median_matches_wide_reference(v in prop::collection::vec(any::<u64>(), 1..60)) {
            let mut s: Vec<u128> = v.iter().map(|&x| x as u128).collect();
            s.sort();
            let n = s.len();
            let want = if n % 2 == 1 { s[n / 2] } else { (s[n / 2 - 1] + s[n / 2]) / 2 };
            prop_assert_eq!(median(&v), Some(want as u64));
        }

        /// A minority of single-slot spikes cannot move the Reading outside the honest range.
        #[test]
        fn minority_spikes_stay_in_honest_range(
            honest in prop::collection::vec(1_000u64..2_000, 5..40),
            spikes in prop::collection::vec(any::<u64>(), 0..4),
        ) {
            prop_assume!(spikes.len() * 2 < honest.len() + spikes.len());
            let mut all = honest.clone();
            all.extend(&spikes);
            let m = median(&all).unwrap();
            // with k < n/2 outliers the median lies between the honest min and max
            prop_assert!(m >= *honest.iter().min().unwrap());
            prop_assert!(m <= *honest.iter().max().unwrap());
        }

        #[test]
        fn coverage_counts_only_lookback(
            t in 100i64..1_000_000,
            offs in prop::collection::vec(-60i64..60, 0..80),
        ) {
            let ts: Vec<i64> = offs.iter().map(|o| t + o).collect();
            let c = coverage(&ts, t);
            let inside = offs.iter().filter(|&&o| (-30..=0).contains(&o)).count();
            prop_assert_eq!(c.count, inside);
            prop_assert_eq!(c.thin, inside < MIN_SAMPLES || c.empty_slices > 0);
            // an empty-slice count never exceeds the slices
            prop_assert!(c.empty_slices as usize <= SLICES);
        }

        #[test]
        fn price_is_monotone_in_quote_and_antitone_in_base(
            q in 1u64..u64::MAX / 4, b in 1u64..u64::MAX / 4, d in 0u8..9,
        ) {
            let (q, b) = (q as u128, b as u128);
            if let (Some(p), Some(p2), Some(p3)) = (
                price_from_reserves(q, b, d),
                price_from_reserves(q + 1, b, d),
                price_from_reserves(q, b + 1, d),
            ) {
                prop_assert!(p2 >= p);
                prop_assert!(p3 <= p);
            }
        }

        /// Market cap against an independent exact-rational reference (floor of the product).
        #[test]
        fn market_cap_matches_reference(price in any::<u64>(), supply in any::<u64>(), d in 0u8..10) {
            let got = market_cap_lamports(price, supply, d);
            let exact = (price as u128) * (supply as u128);
            let denom = 10u128.pow(d as u32) * 1_000_000_000u128;
            let want = exact / denom;
            match got {
                Some(g) => prop_assert_eq!(g as u128, want),
                None => prop_assert!(want > u64::MAX as u128),
            }
        }
    }
}
