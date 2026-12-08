//! Pure maths for the Solana game day: no Solana or Anchor dependency, so the program,
//! the Crank and the browser Check can share it. Later tickets add the Reading median,
//! coverage rule, market cap, Liquidity cap and seed price.

/// Share price in cents for a chance expressed as parts per 10_000, rounded to the nearest cent.
pub fn cents_from_bps(bps: u32) -> u32 {
    (bps.min(10_000) + 50) / 100
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_to_nearest_cent() {
        assert_eq!(cents_from_bps(0), 0);
        assert_eq!(cents_from_bps(4_149), 41);
        assert_eq!(cents_from_bps(4_150), 42);
        assert_eq!(cents_from_bps(10_000), 100);
        assert_eq!(cents_from_bps(99_999), 100);
    }
}
