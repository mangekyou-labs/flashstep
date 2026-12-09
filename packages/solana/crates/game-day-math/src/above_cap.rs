//! Above a market cap: the menu, the seed price and the Liquidity cap.
//! Off-chain maths for the Crank (floats are fine here, the program never calls it).

/// Menu steps as parts per 10_000 of the market cap now: -50%, -20%, +20%, +50%, 2x.
pub const MENU_BPS: [u32; 5] = [5_000, 8_000, 12_000, 15_000, 20_000];
/// A seed outside 10c to 90c is not offered (both ends inclusive).
pub const MIN_SEED_BPS: u16 = 1_000;
pub const MAX_SEED_BPS: u16 = 9_000;
/// Liquidity cap: 1.2% of Q times d.
pub const CAP_BPS: u128 = 120;
/// The smallest seed V0 worth opening: $50 in micro-USDC.
pub const MIN_V0_USDC: u64 = 50_000_000;

/// The standard normal CDF. Exact series (no tabulated approximation), so it is monotone and
/// symmetric to rounding.
pub fn phi(x: f64) -> f64 {
    if x.is_nan() {
        return f64::NAN;
    }
    let a = x.abs();
    if a > 9.0 {
        return if x > 0.0 { 1.0 } else { 0.0 };
    }
    let pdf = (-0.5 * a * a).exp() / (2.0 * std::f64::consts::PI).sqrt();
    // x + x^3/3 + x^5/15 + ... = sum x^(2k+1) / (2k+1)!!
    let (mut term, mut sum) = (a, a);
    for k in 1..2000 {
        term *= a * a / (2 * k + 1) as f64;
        sum += term;
        if term < sum * 1e-17 {
            break;
        }
    }
    let d = pdf * sum;
    (if x >= 0.0 { 0.5 + d } else { 0.5 - d }).clamp(0.0, 1.0)
}

/// Seed price in bps: Phi(ln(cap_now / threshold) / (sigma sqrt(time_left))), with
/// `var_per_sec` = sigma squared per second. `None` if the inputs are unusable or the seed
/// falls outside 10c to 90c.
pub fn seed_bps_from_var(cap_now: f64, threshold: f64, var_per_sec: f64, time_left_secs: f64) -> Option<u16> {
    let ok = |x: f64| x.is_finite() && x > 0.0;
    if !(ok(cap_now) && ok(threshold) && ok(var_per_sec) && ok(time_left_secs)) {
        return None;
    }
    let z = (cap_now / threshold).ln() / (var_per_sec * time_left_secs).sqrt();
    let bps = (phi(z) * 10_000.0).round() as u16;
    (MIN_SEED_BPS..=MAX_SEED_BPS).contains(&bps).then_some(bps)
}

/// As [`seed_bps_from_var`] with sigma given per root-second.
pub fn seed_bps(cap_now: f64, threshold: f64, sigma_per_sqrt_sec: f64, time_left_secs: f64) -> Option<u16> {
    seed_bps_from_var(cap_now, threshold, sigma_per_sqrt_sec * sigma_per_sqrt_sec, time_left_secs)
}

/// Variance per second of the log price from `(unix_secs, price)` points, strictly increasing
/// in time: the sum of squared log returns over the time spanned. `None` for fewer than two
/// points, a non-increasing time, or a non-positive price.
pub fn var_per_sec(points: &[(i64, f64)]) -> Option<f64> {
    if points.len() < 2 {
        return None;
    }
    let mut ss = 0.0;
    for w in points.windows(2) {
        let ((t0, p0), (t1, p1)) = (w[0], w[1]);
        if t1 <= t0 || !(p0 > 0.0 && p1 > 0.0 && p0.is_finite() && p1.is_finite()) {
            return None;
        }
        ss += (p1 / p0).ln().powi(2);
    }
    let span = points[points.len() - 1].0 - points[0].0;
    Some(ss / span as f64)
}

/// Rounds to two significant figures, so thresholds read as $1.2M, not $1,234,567.
pub fn round_readable(x: f64) -> f64 {
    if !(x.is_finite() && x > 0.0) {
        return x;
    }
    let p = 1 - x.log10().floor() as i32;
    if p >= 0 {
        let s = 10f64.powi(p);
        (x * s).round() / s
    } else {
        let s = 10f64.powi(-p);
        (x / s).round() * s
    }
}

/// The other half of a mirrored pair: -20% with +20%, -50% with 2x. +50% has none.
pub fn mirror_of(menu_bps: u32) -> Option<u32> {
    match menu_bps {
        8_000 => Some(12_000),
        12_000 => Some(8_000),
        5_000 => Some(20_000),
        20_000 => Some(5_000),
        _ => None,
    }
}

/// Threshold distance d in bps.
pub fn distance_bps(menu_bps: u32) -> u32 {
    menu_bps.abs_diff(10_000)
}

/// Q (lamports) in micro-USDC, with the SOL price in micro-USD per SOL.
pub fn quote_usdc(quote_lamports: u64, sol_usd_micro: u64) -> u64 {
    u64::try_from(u128::from(quote_lamports) * u128::from(sol_usd_micro) / 1_000_000_000).unwrap_or(u64::MAX)
}

/// Liquidity cap V0 = 1.2% x Q x d in micro-USDC. `None` under the $50 floor ("Not enough liquidity").
pub fn liquidity_cap_usdc(quote_usdc: u64, d_bps: u32) -> Option<u64> {
    let v = u128::from(quote_usdc) * CAP_BPS * u128::from(d_bps) / (10_000 * 10_000);
    let v = u64::try_from(v).unwrap_or(u64::MAX);
    (v >= MIN_V0_USDC).then_some(v)
}

/// Up or down (d = 5%) is offered only where its cap clears the floor, about Q = $83k.
pub fn up_or_down_offered(quote_usdc: u64) -> bool {
    liquidity_cap_usdc(quote_usdc, 500).is_some()
}

/// Everything read at the opening Reading.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OpenFacts {
    pub cap_now_usd: f64,
    pub var_per_sec: f64,
    pub time_left_secs: f64,
    /// Q in micro-USDC.
    pub quote_usdc: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SidePlan {
    pub menu_bps: u32,
    pub threshold_usd: f64,
    pub seed_bps: u16,
    pub cap_usdc: u64,
}

/// The mirrored pair, `low` the below-the-cap threshold.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PairPlan {
    pub low: SidePlan,
    pub high: SidePlan,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotOffered {
    BadInput,
    NoMirror,
    SeedOutOfRange,
    NotEnoughLiquidity,
}

fn side(f: &OpenFacts, menu_bps: u32) -> Result<SidePlan, NotOffered> {
    let threshold_usd = round_readable(f.cap_now_usd * f64::from(menu_bps) / 10_000.0);
    let seed = seed_bps_from_var(f.cap_now_usd, threshold_usd, f.var_per_sec, f.time_left_secs).ok_or(NotOffered::SeedOutOfRange)?;
    let cap = liquidity_cap_usdc(f.quote_usdc, distance_bps(menu_bps)).ok_or(NotOffered::NotEnoughLiquidity)?;
    Ok(SidePlan { menu_bps, threshold_usd, seed_bps: seed, cap_usdc: cap })
}

/// Plans the mirrored pair holding `menu_bps`. If either side can't be offered, neither is.
pub fn plan_pair(f: &OpenFacts, menu_bps: u32) -> Result<PairPlan, NotOffered> {
    let ok = |x: f64| x.is_finite() && x > 0.0;
    if !(ok(f.cap_now_usd) && ok(f.var_per_sec) && ok(f.time_left_secs)) {
        return Err(NotOffered::BadInput);
    }
    let other = mirror_of(menu_bps).ok_or(NotOffered::NoMirror)?;
    let (lo, hi) = if menu_bps < other { (menu_bps, other) } else { (other, menu_bps) };
    match (side(f, lo), side(f, hi)) {
        (Ok(low), Ok(high)) => Ok(PairPlan { low, high }),
        (Err(e), _) | (_, Err(e)) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phi_known_values() {
        assert!((phi(0.0) - 0.5).abs() < 1e-9);
        assert!((phi(1.0) - 0.841_344_746).abs() < 1e-6);
        assert!((phi(-1.96) - 0.024_997_895).abs() < 1e-6);
    }

    #[test]
    fn seed_is_a_coin_flip_at_the_money_and_rises_as_the_cap_clears_the_threshold() {
        // cap == threshold -> 50%
        assert_eq!(seed_bps(1000.0, 1000.0, 0.01, 3600.0), Some(5000));
        // ln(1.2)=0.18232, sigma*sqrt(T)=0.1 -> z=1.8232 -> 96.58% -> outside 10-90
        assert_eq!(seed_bps(1200.0, 1000.0, 0.1 / 3600f64.sqrt(), 3600.0), None);
        // z = 1.0 -> 8413 bps
        let s = 0.18232155679395462 / 1.0 / 3600f64.sqrt();
        assert_eq!(seed_bps(1200.0, 1000.0, s, 3600.0), Some(8413));
        // below the threshold, z = -1 -> 1587
        let s = 0.2231435513142097 / 3600f64.sqrt(); // ln(1000/800)
        assert_eq!(seed_bps(800.0, 1000.0, s, 3600.0), Some(1587));
    }

    #[test]
    fn seed_edges_are_inclusive_and_bad_inputs_refuse() {
        assert_eq!(seed_bps(0.0, 1000.0, 0.01, 60.0), None);
        assert_eq!(seed_bps(1000.0, 1000.0, 0.0, 60.0), None);
        assert_eq!(seed_bps(1000.0, 1000.0, 0.01, 0.0), None);
        assert_eq!(seed_bps(f64::NAN, 1000.0, 0.01, 60.0), None);
    }

    #[test]
    fn readable_rounding_keeps_two_significant_figures() {
        assert_eq!(round_readable(1_234_567.0), 1_200_000.0);
        assert_eq!(round_readable(98_765.0), 99_000.0);
        assert_eq!(round_readable(0.0123456), 0.012);
        assert_eq!(round_readable(9.96), 10.0);
    }

    #[test]
    fn menu_steps_and_mirror_pairs() {
        assert_eq!(MENU_BPS, [5_000, 8_000, 12_000, 15_000, 20_000]);
        assert_eq!(mirror_of(8_000), Some(12_000));
        assert_eq!(mirror_of(12_000), Some(8_000));
        assert_eq!(mirror_of(5_000), Some(20_000));
        assert_eq!(mirror_of(20_000), Some(5_000));
        assert_eq!(mirror_of(15_000), None); // +50% has no mirror, so it is never offered
        assert_eq!(distance_bps(8_000), 2_000);
        assert_eq!(distance_bps(20_000), 10_000);
    }

    #[test]
    fn liquidity_cap_follows_one_point_two_percent_of_q_times_d() {
        // Q = $83,334 (micro-USD), d = 5% -> $50.00
        let q = 83_334_000_000u64;
        assert_eq!(liquidity_cap_usdc(q, 500), Some(50_000_400));
        // under the $50 floor
        assert_eq!(liquidity_cap_usdc(83_000_000_000, 500), None);
        // Q = $10k at d = 50% -> $60
        assert_eq!(liquidity_cap_usdc(10_000_000_000, 5_000), Some(60_000_000));
    }

    #[test]
    fn q_in_usdc_converts_lamports_with_the_posted_sol_price() {
        // 1000 SOL at $150.25
        assert_eq!(quote_usdc(1_000_000_000_000, 150_250_000), 150_250_000_000);
    }

    #[test]
    fn realised_vol_of_a_constant_series_is_zero_and_of_a_doubling_is_known() {
        assert_eq!(var_per_sec(&[(0, 5.0), (60, 5.0), (120, 5.0)]), Some(0.0));
        // one step ln(2) over 100 s -> variance per second = ln(2)^2 / 100
        let v = var_per_sec(&[(0, 1.0), (100, 2.0)]).unwrap();
        assert!((v - (2f64.ln().powi(2) / 100.0)).abs() < 1e-12);
        assert_eq!(var_per_sec(&[(0, 1.0)]), None);
        assert_eq!(var_per_sec(&[(0, 1.0), (0, 2.0)]), None);
    }

    #[test]
    fn a_pair_is_offered_only_if_both_seeds_and_both_caps_pass() {
        let facts = OpenFacts {
            cap_now_usd: 1_000_000.0,
            var_per_sec: 0.2f64.powi(2) / 3600.0, // sigma 20% over an hour
            time_left_secs: 3600.0,
            quote_usdc: 200_000_000_000, // $200k
        };
        // -20%/+20%: seeds ~ P(above 800k)=Phi(ln(1.25)/0.2)=Phi(1.1157)=0.868, P(above 1.2M)=Phi(-0.9116)=0.181
        let p = plan_pair(&facts, 8_000).unwrap();
        assert_eq!(p.low.threshold_usd, 800_000.0);
        assert_eq!(p.high.threshold_usd, 1_200_000.0);
        assert_eq!(p.low.seed_bps, 8677);
        assert_eq!(p.high.seed_bps, 1810);
        // cap = 1.2% x $200k x 20% = $480
        assert_eq!(p.low.cap_usdc, 480_000_000);
        // -50%/2x: below -> Phi(ln2/0.2)=0.9997 -> out of range, so neither is offered
        assert_eq!(plan_pair(&facts, 5_000), Err(NotOffered::SeedOutOfRange));
        // asking for the high side gives the same pair
        assert_eq!(plan_pair(&facts, 12_000).unwrap(), p);
        // +50% has no mirror
        assert_eq!(plan_pair(&facts, 15_000), Err(NotOffered::NoMirror));
    }

    #[test]
    fn thin_liquidity_shows_not_enough_liquidity() {
        let facts = OpenFacts { cap_now_usd: 1_000_000.0, var_per_sec: 0.2f64.powi(2) / 3600.0, time_left_secs: 3600.0, quote_usdc: 1_000_000_000 };
        assert_eq!(plan_pair(&facts, 8_000), Err(NotOffered::NotEnoughLiquidity));
    }

    #[test]
    fn up_or_down_q_rule_passes_at_about_83k() {
        assert!(!up_or_down_offered(83_000_000_000));
        assert!(up_or_down_offered(83_334_000_000));
    }

    use proptest::prelude::*;
    proptest! {
        #[test]
        fn phi_is_monotone_symmetric_and_bounded(x in -8.0f64..8.0, dx in 0.0f64..2.0) {
            prop_assert!(phi(x) <= phi(x + dx) + 1e-12);
            prop_assert!((phi(x) + phi(-x) - 1.0).abs() < 1e-7);
            prop_assert!((0.0..=1.0).contains(&phi(x)));
        }

        #[test]
        fn seed_never_leaves_the_band_and_falls_as_the_threshold_rises(
            cap in 1.0f64..1e9, t1 in 1.0f64..1e9, t2 in 1.0f64..1e9,
            s in 1e-6f64..0.05, left in 1.0f64..7200.0,
        ) {
            let (lo, hi) = if t1 <= t2 { (t1, t2) } else { (t2, t1) };
            if let Some(b) = seed_bps(cap, lo, s, left) { prop_assert!((1000..=9000).contains(&b)); }
            if let (Some(a), Some(b)) = (seed_bps(cap, lo, s, left), seed_bps(cap, hi, s, left)) {
                prop_assert!(a + 1 >= b); // monotone, allowing one bp of rounding
            }
        }

        #[test]
        fn mirror_seeds_are_complements_when_symmetric_in_log_space(
            cap in 1e3f64..1e9, s in 1e-4f64..0.02, left in 60.0f64..7200.0, k in 0.05f64..0.6,
        ) {
            // thresholds cap*e^k and cap*e^-k: P(above high) + P(above low) = 1 (within rounding)
            let hi = seed_bps(cap, cap * k.exp(), s, left);
            let lo = seed_bps(cap, cap * (-k).exp(), s, left);
            if let (Some(h), Some(l)) = (hi, lo) { prop_assert!((h as i32 + l as i32 - 10_000).abs() <= 2); }
        }

        #[test]
        fn cap_is_monotone_in_q_and_d_and_never_overflows(q in 0u64..u64::MAX, d in 0u32..20_000, q2 in 0u64..u64::MAX) {
            let (a, b) = if q <= q2 { (q, q2) } else { (q2, q) };
            match (liquidity_cap_usdc(a, d), liquidity_cap_usdc(b, d)) {
                (Some(x), Some(y)) => prop_assert!(x <= y),
                (Some(_), None) => prop_assert!(false, "a larger Q lost its cap"),
                _ => {}
            }
            if let Some(c) = liquidity_cap_usdc(q, d) { prop_assert!(c >= MIN_V0_USDC); }
        }

        #[test]
        fn rounding_stays_within_five_percent_and_is_idempotent(x in 1e-6f64..1e13) {
            let r = round_readable(x);
            prop_assert!((r - x).abs() / x <= 0.0501);
            prop_assert_eq!(round_readable(r), r);
        }

        #[test]
        fn var_per_sec_is_non_negative(prices in proptest::collection::vec(1e-6f64..1e6, 2..50)) {
            let pts: Vec<(i64, f64)> = prices.iter().enumerate().map(|(i, p)| (i as i64 * 60, *p)).collect();
            prop_assert!(var_per_sec(&pts).unwrap() >= 0.0);
        }
    }
}
