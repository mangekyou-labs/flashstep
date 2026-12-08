//! Pure maths of the LP vault: share price, the seed V₀ and its three bounds, the
//! per-coin headroom, and the 80/10/10 fee split. No Solana types, so proptest and the
//! LiteSVM tests can check it against independent references.

/// V₀ is never below $50 (6-decimal USDC); below it the Template greys out.
pub const MIN_V0_USDC: u64 = 50 * 1_000_000;
/// The vault seeds at most this share of the epoch NAV: 2%.
pub const NAV_SEED_BPS: u128 = 200;
/// The Liquidity cap is 1.2% of the quote reserve times d.
pub const CAP_BPS: u128 = 120;

/// Liquidity cap in USDC units: 1.2% x Q x d, with `d_bps` the 5% (500) or the threshold
/// distance in basis points and `quote_reserve_usdc` the venue's quote reserve in USDC.
pub fn liquidity_cap(quote_reserve_usdc: u64, d_bps: u32) -> u64 {
    let v = quote_reserve_usdc as u128 * CAP_BPS * d_bps as u128 / (10_000 * 10_000);
    v.min(u64::MAX as u128) as u64
}

/// One coin's open markets share a single Liquidity cap at the smallest d.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CoinBook {
    pub open_markets: u32,
    pub total_v0: u64,
    /// The smallest cap among open markets (meaningful while `open_markets > 0`).
    pub min_cap: u64,
}

impl CoinBook {
    /// The cap that binds if a market with `cap` opened now.
    pub fn effective_cap(&self, cap: u64) -> u64 {
        if self.open_markets > 0 {
            cap.min(self.min_cap)
        } else {
            cap
        }
    }
    pub fn headroom(&self, cap: u64) -> u64 {
        self.effective_cap(cap).saturating_sub(self.total_v0)
    }
}

/// V₀ = min(Liquidity cap, 2% of epoch NAV, the coin's headroom). `None` below the floor.
pub fn seed_v0(cap: u64, epoch_nav: u64, book: &CoinBook, min_v0: u64) -> Option<u64> {
    let nav_bound = (epoch_nav as u128 * NAV_SEED_BPS / 10_000) as u64;
    let v0 = cap.min(nav_bound).min(book.headroom(cap));
    (v0 >= min_v0 && v0 > 0).then_some(v0)
}

/// Shares minted for `amount` at the current plain-USDC NAV. The first deposit is 1:1.
/// Floored, so the depositor never gains from rounding. `None` if nothing would be minted
/// or the vault holds shares against no USDC.
pub fn shares_for_deposit(amount: u64, nav: u64, total_shares: u64) -> Option<u64> {
    let s = if total_shares == 0 {
        amount as u128
    } else {
        if nav == 0 {
            return None;
        }
        amount as u128 * total_shares as u128 / nav as u128
    };
    let s = u64::try_from(s).ok()?;
    (s > 0).then_some(s)
}

/// USDC paid for `shares` at the current NAV, floored. Never above `nav`.
pub fn usdc_for_shares(shares: u64, nav: u64, total_shares: u64) -> u64 {
    if total_shares == 0 {
        return 0;
    }
    (shares as u128 * nav as u128 / total_shares as u128) as u64
}

/// Split a settled market's fees: (vault, streamer, product). The Streamer and product get
/// a floored tenth each; the vault gets the rest (80% plus rounding), so nobody else's
/// share rounds up at the vault's expense.
pub fn split_fees(fees: u64) -> (u64, u64, u64) {
    let tenth = fees / 10;
    (fees - 2 * tenth, tenth, tenth)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    const U: u64 = 1_000_000;

    #[test]
    fn cap_is_one_point_two_percent_of_q_times_d() {
        // Q = $83,000, d = 5%: 1.2% x 83,000 x 0.05 = $49.80.
        assert_eq!(liquidity_cap(83_000 * U, 500), 49_800_000);
        // Q = $1M, d = 20%: $2,400.
        assert_eq!(liquidity_cap(1_000_000 * U, 2_000), 2_400 * U);
    }

    #[test]
    fn v0_is_the_smallest_of_cap_two_percent_nav_and_headroom() {
        let none = CoinBook::default();
        // cap $500, NAV $10k -> 2% = $200: NAV binds.
        assert_eq!(seed_v0(500 * U, 10_000 * U, &none, MIN_V0_USDC), Some(200 * U));
        // cap $120 binds.
        assert_eq!(seed_v0(120 * U, 10_000 * U, &none, MIN_V0_USDC), Some(120 * U));
        // headroom binds: $100 already open under a $150 cap.
        let b = CoinBook { open_markets: 1, total_v0: 100 * U, min_cap: 150 * U };
        assert_eq!(seed_v0(400 * U, 100_000 * U, &b, MIN_V0_USDC), Some(50 * U));
    }

    #[test]
    fn below_the_floor_there_is_no_seed() {
        let none = CoinBook::default();
        assert_eq!(seed_v0(40 * U, 100_000 * U, &none, MIN_V0_USDC), None);
        assert_eq!(seed_v0(500 * U, 2_000 * U, &none, MIN_V0_USDC), None); // 2% = $40
        let full = CoinBook { open_markets: 1, total_v0: 100 * U, min_cap: 100 * U };
        assert_eq!(seed_v0(500 * U, 100_000 * U, &full, MIN_V0_USDC), None);
    }

    #[test]
    fn a_coins_markets_share_one_cap_at_the_smallest_d() {
        // A big-d market ($1000 cap) opened first, then a small-d one ($100 cap): the
        // small cap now binds the total, and $600 is already out.
        let b = CoinBook { open_markets: 1, total_v0: 600 * U, min_cap: 1_000 * U };
        assert_eq!(b.headroom(100 * U), 0);
        assert_eq!(seed_v0(100 * U, 1_000_000 * U, &b, MIN_V0_USDC), None);
    }

    #[test]
    fn the_first_deposit_is_one_to_one_and_later_ones_follow_nav() {
        assert_eq!(shares_for_deposit(100 * U, 0, 0), Some(100 * U));
        // NAV doubled: $100 buys half the shares.
        assert_eq!(shares_for_deposit(100 * U, 2_000 * U, 1_000 * U), Some(50 * U));
        assert_eq!(shares_for_deposit(100 * U, 0, 1_000 * U), None);
        assert_eq!(shares_for_deposit(1, 1_000 * U, 1), None); // rounds to nothing
        assert_eq!(usdc_for_shares(50 * U, 2_000 * U, 1_000 * U), 100 * U);
    }

    #[test]
    fn fees_split_80_10_10_with_the_remainder_to_the_vault() {
        assert_eq!(split_fees(1_000_000), (800_000, 100_000, 100_000));
        assert_eq!(split_fees(19), (17, 1, 1));
        assert_eq!(split_fees(9), (9, 0, 0));
        assert_eq!(split_fees(0), (0, 0, 0));
    }

    proptest! {
        #[test]
        fn v0_never_exceeds_any_bound(cap in 0u64..10u64.pow(13), nav in 0u64..10u64.pow(15),
                                      open in 0u32..4, total in 0u64..10u64.pow(13),
                                      min_cap in 0u64..10u64.pow(13)) {
            let b = CoinBook { open_markets: open, total_v0: total, min_cap };
            if let Some(v) = seed_v0(cap, nav, &b, MIN_V0_USDC) {
                prop_assert!(v <= cap);
                prop_assert!(v as u128 * 10_000 <= nav as u128 * 200);
                prop_assert!(v <= b.headroom(cap));
                prop_assert!(v >= MIN_V0_USDC);
                // The coin's total stays inside the one cap.
                prop_assert!(total + v <= b.effective_cap(cap));
            }
        }

        #[test]
        fn fees_split_exactly_and_the_others_never_exceed_ten_percent(f in any::<u64>()) {
            let (v, s, p) = split_fees(f);
            prop_assert_eq!(v as u128 + s as u128 + p as u128, f as u128);
            prop_assert!(s as u128 * 10 <= f as u128 && p as u128 * 10 <= f as u128);
            prop_assert_eq!(s, p);
            prop_assert!(v as u128 * 10 >= f as u128 * 8);
        }

        #[test]
        fn deposit_then_withdraw_never_gains(amount in 1u64..10u64.pow(13),
                                             nav in 1u64..10u64.pow(14),
                                             total in 1u64..10u64.pow(14)) {
            if let Some(s) = shares_for_deposit(amount, nav, total) {
                let nav2 = nav + amount;
                let back = usdc_for_shares(s, nav2, total + s);
                prop_assert!(back <= amount);
                prop_assert!(back <= nav2);
            }
        }

        #[test]
        fn a_payout_never_exceeds_nav(shares in 0u64..10u64.pow(14), extra in 0u64..10u64.pow(14),
                                      nav in 0u64..10u64.pow(15)) {
            let total = shares + extra + 1;
            prop_assert!(usdc_for_shares(shares, nav, total) <= nav);
        }
    }
}
