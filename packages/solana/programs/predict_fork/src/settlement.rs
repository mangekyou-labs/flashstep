//! Settlement is a pure function of the two Readings and the market's Template. Nobody
//! reports a result. A Tie, a thin Reading at either end, or a market cap that can't be
//! read ends in a Split.

use crate::state::{Outcome, Template};

/// The facts `settle` takes from one Reading account of the Readings program.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReadingFacts {
    pub thin: bool,
    /// Median Sample price, lamports per whole token times 1e9.
    pub median_price: u64,
    /// `None` unless the mint authority is revoked.
    pub market_cap_lamports: Option<u64>,
}

/// The Outcome for a market given its start and end Readings.
pub fn outcome_from_readings(
    template: Template,
    start: ReadingFacts,
    end: ReadingFacts,
) -> Outcome {
    if start.thin || end.thin {
        return Outcome::Split;
    }
    match template {
        Template::UpOrDown => compare(end.median_price, start.median_price),
        Template::AboveMarketCap { threshold_lamports } => match end.market_cap_lamports {
            Some(cap) => compare(cap, threshold_lamports),
            None => Outcome::Split,
        },
    }
}

/// YES if `a > b`, NO if `a < b`, Split on a Tie.
fn compare(a: u64, b: u64) -> Outcome {
    match a.cmp(&b) {
        core::cmp::Ordering::Greater => Outcome::Yes,
        core::cmp::Ordering::Less => Outcome::No,
        core::cmp::Ordering::Equal => Outcome::Split,
    }
}

/// What a holder of `yes` and `no` shares is paid, in collateral units, for an Outcome.
/// Split pays 50 cents a share: half of the total share count, floored.
pub fn payout(outcome: Outcome, yes: u64, no: u64) -> u64 {
    match outcome {
        Outcome::Yes => yes,
        Outcome::No => no,
        Outcome::Split => ((yes as u128 + no as u128) / 2) as u64,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(price: u64, cap: Option<u64>) -> ReadingFacts {
        ReadingFacts {
            thin: false,
            median_price: price,
            market_cap_lamports: cap,
        }
    }

    #[test]
    fn up_or_down_compares_the_two_medians() {
        let t = Template::UpOrDown;
        assert_eq!(
            outcome_from_readings(t, r(100, None), r(101, None)),
            Outcome::Yes
        );
        assert_eq!(
            outcome_from_readings(t, r(100, None), r(99, None)),
            Outcome::No
        );
        assert_eq!(
            outcome_from_readings(t, r(100, None), r(100, None)),
            Outcome::Split
        );
    }

    #[test]
    fn above_market_cap_compares_the_end_cap_with_the_threshold() {
        let t = Template::AboveMarketCap {
            threshold_lamports: 1_000,
        };
        assert_eq!(
            outcome_from_readings(t, r(1, None), r(1, Some(1_001))),
            Outcome::Yes
        );
        assert_eq!(
            outcome_from_readings(t, r(1, None), r(1, Some(999))),
            Outcome::No
        );
        assert_eq!(
            outcome_from_readings(t, r(1, None), r(1, Some(1_000))),
            Outcome::Split
        );
        // Mint authority not revoked: no market cap, so no side can be called.
        assert_eq!(
            outcome_from_readings(t, r(1, None), r(1, None)),
            Outcome::Split
        );
    }

    #[test]
    fn a_thin_reading_at_either_end_is_a_split() {
        let thin = ReadingFacts {
            thin: true,
            ..r(100, Some(5_000))
        };
        for t in [
            Template::UpOrDown,
            Template::AboveMarketCap {
                threshold_lamports: 1,
            },
        ] {
            assert_eq!(
                outcome_from_readings(t, thin, r(200, Some(9_000))),
                Outcome::Split
            );
            assert_eq!(
                outcome_from_readings(t, r(100, Some(5_000)), thin),
                Outcome::Split
            );
        }
    }

    #[test]
    fn split_pays_fifty_cents_a_share() {
        // 1 share = 1_000_000 units at 6 decimals.
        assert_eq!(payout(Outcome::Split, 1_000_000, 0), 500_000);
        assert_eq!(payout(Outcome::Split, 0, 1_000_000), 500_000);
        assert_eq!(payout(Outcome::Split, 1_000_000, 1_000_000), 1_000_000);
        assert_eq!(payout(Outcome::Yes, 7, 9), 7);
        assert_eq!(payout(Outcome::No, 7, 9), 9);
        assert_eq!(payout(Outcome::Split, u64::MAX, u64::MAX), u64::MAX);
    }
}
