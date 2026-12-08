//! On-chain state for the Predict fork: Market and LpPosition accounts.
//!
//! All fixed-point fields use Q64.64 encoding (stored as `u128`, converted via
//! `I80F48` helpers). See the Paradigm pm-AMM paper for formula references.

use anchor_lang::prelude::*;
use fixed::types::I80F48;

use crate::errors::PmAmmError;

// ============================================================================
// Side enum
// ============================================================================

/// How a market ended. Nobody reports it: `settle` derives it from the Readings program's
/// two Readings, and `split` records Split when nobody settled within `EXPIRY_SECS`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Yes,
    No,
    /// Every share pays 50 cents: a Tie, a thin Reading at either end, or Expired.
    Split,
}

/// What a Stream market asks. Both are decided from Readings (see `settlement`).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Template {
    /// YES if the end Reading's price is above the start Reading's price.
    UpOrDown,
    /// YES if the end Reading's market cap is above `threshold_lamports`.
    AboveMarketCap { threshold_lamports: u64 },
}

// ============================================================================
// Market — PDA seeds: [b"market", market_id.to_le_bytes()]
// ============================================================================

#[account]
pub struct Market {
    pub authority: Pubkey,
    pub market_id: u64,
    pub collateral_mint: Pubkey, // USDC
    pub yes_mint: Pubkey,
    pub no_mint: Pubkey,
    pub vault: Pubkey, // single USDC vault

    pub start_ts: i64,
    /// T in the pm-AMM maths: the Cutoff, the start of the end Reading's lookback.
    pub end_ts: i64,

    // AMM params — Q64.64 stored as u128
    pub l_zero: u128,      // L_0 constant
    pub reserve_yes: u128, // x (YES reserve)
    pub reserve_no: u128,  // y (NO reserve)

    // Accrual dC_t — per-share accumulators (Q64.64)
    pub last_accrual_ts: i64,
    pub cum_yes_per_share: u128, // cumulative YES released per LP share
    pub cum_no_per_share: u128,  // cumulative NO released per LP share

    // Stats
    pub total_yes_distributed: u64, // total YES tokens distributed to LPs
    pub total_no_distributed: u64,  // total NO tokens distributed to LPs

    // LP accounting
    pub total_lp_shares: u128,

    // Resolution
    pub resolved: bool,
    /// 0 = not settled, 1 = Yes, 2 = No, 3 = Split.
    pub outcome: u8,

    pub bump: u8,

    // Market name (UTF-8, zero-padded)
    pub name: [u8; 64],

    // EXTENSION over the paper: initial YES price in basis points.
    // 5000 = 50%, range [100, 9900]. Used at first deposit to seed reserves.
    // 0 = legacy default (50%). The per-leg math stays paper-exact; only the
    // calibration point moves.
    pub initial_price_bps: u16,

    // EXTENSION (entry-side surplus fix): tokens that LPs' deposits back but the
    // pool does not hold. Calibrating `max(x, y) = deposit` (fix #1) locks
    // `deposit` USDC for `x` YES + `y` NO, so `deposit - x` YES (or `- y` NO) is
    // owed to the depositor. Credited to `LpPosition::excess_*` and minted
    // lazily on claim/withdraw; counted in the swap solvency guard until then.
    pub unclaimed_excess_yes: u64,
    pub unclaimed_excess_no: u64,

    // ---- Fork fields: open time, Cutoff, Readings, fee ----
    /// Nobody can deposit or swap before this.
    pub open_ts: i64,
    /// Flat fee on the USDC leg of a swap, in basis points, set per market.
    pub fee_bps: u16,
    /// 0 = Up or down, 1 = Above a market cap.
    pub template: u8,
    /// The market cap threshold in lamports for Above a market cap, else 0.
    pub threshold_lamports: u64,
    /// The key the Readings program files this market's Readings under.
    pub reading_market: Pubkey,
    /// The start Reading's pinned time.
    pub start_pinned_at: i64,
    /// The end Reading's pinned time. `end_ts` is this minus the 30 s lookback.
    pub end_pinned_at: i64,
    /// This market's own fee account (a PDA token account), so no swap touches a global one.
    pub fee_vault: Pubkey,
    /// Who `sweep_fees` pays once the market has settled. The vault ticket re-points this.
    pub fee_recipient: Pubkey,
    pub settled_at: i64,
    /// Set when the LP vault seeds the market: the Streamer's tenth of the fees. The default
    /// key means the fees are not split and `sweep_fees` pays `fee_recipient` all of them.
    pub streamer: Pubkey,
    /// The product's tenth, set with `streamer`.
    pub product: Pubkey,
}

impl Market {
    pub const SEED: &'static [u8] = b"market";

    /// Space: 8 discriminator + fields.
    pub const LEN: usize = 8 // discriminator
        + 32 // authority
        + 8  // market_id
        + 32 // collateral_mint
        + 32 // yes_mint
        + 32 // no_mint
        + 32 // vault
        + 8  // start_ts
        + 8  // end_ts
        + 16 // l_zero
        + 16 // reserve_yes
        + 16 // reserve_no
        + 8  // last_accrual_ts
        + 16 // cum_yes_per_share
        + 16 // cum_no_per_share
        + 8  // total_yes_distributed
        + 8  // total_no_distributed
        + 16 // total_lp_shares
        + 1  // resolved
        + 1  // outcome
        + 1  // bump
        + 64 // name
        + 2  // initial_price_bps
        + 16 // unclaimed_excess_yes + unclaimed_excess_no
        + 8  // open_ts
        + 2  // fee_bps
        + 1  // template
        + 8  // threshold_lamports
        + 32 // reading_market
        + 8  // start_pinned_at
        + 8  // end_pinned_at
        + 32 // fee_vault
        + 32 // fee_recipient
        + 8  // settled_at
        + 32 // streamer
        + 32; // product

    // --- Q64.64 helpers ---

    pub fn l_zero_fixed(&self) -> I80F48 {
        I80F48::from_bits(self.l_zero as i128)
    }
    pub fn set_l_zero_fixed(&mut self, v: I80F48) {
        self.l_zero = v.to_bits() as u128;
    }

    pub fn reserve_yes_fixed(&self) -> I80F48 {
        I80F48::from_bits(self.reserve_yes as i128)
    }
    pub fn set_reserve_yes_fixed(&mut self, v: I80F48) {
        self.reserve_yes = v.to_bits() as u128;
    }

    pub fn reserve_no_fixed(&self) -> I80F48 {
        I80F48::from_bits(self.reserve_no as i128)
    }
    pub fn set_reserve_no_fixed(&mut self, v: I80F48) {
        self.reserve_no = v.to_bits() as u128;
    }

    pub fn cum_yes_per_share_fixed(&self) -> I80F48 {
        I80F48::from_bits(self.cum_yes_per_share as i128)
    }
    pub fn set_cum_yes_per_share_fixed(&mut self, v: I80F48) {
        self.cum_yes_per_share = v.to_bits() as u128;
    }

    pub fn cum_no_per_share_fixed(&self) -> I80F48 {
        I80F48::from_bits(self.cum_no_per_share as i128)
    }
    pub fn set_cum_no_per_share_fixed(&mut self, v: I80F48) {
        self.cum_no_per_share = v.to_bits() as u128;
    }

    pub fn total_lp_shares_fixed(&self) -> I80F48 {
        I80F48::from_bits(self.total_lp_shares as i128)
    }
    pub fn set_total_lp_shares_fixed(&mut self, v: I80F48) {
        self.total_lp_shares = v.to_bits() as u128;
    }

    /// Return the market name as a UTF-8 string (trailing zeros trimmed).
    pub fn name_str(&self) -> &str {
        let len = self
            .name
            .iter()
            .position(|&b| b == 0)
            .unwrap_or(self.name.len());
        core::str::from_utf8(&self.name[..len]).unwrap_or("")
    }

    /// L_eff = L_0 * sqrt(T - t). Paper section 8.
    pub fn l_effective(&self, now: i64) -> Result<I80F48> {
        crate::pm_math::l_effective(self.l_zero_fixed(), self.end_ts - now)
    }

    /// Resolved initial YES price as I80F48 fraction.
    /// 0 (legacy / unset) maps to 0.5. Otherwise basis points / 10_000.
    pub fn initial_price_fixed(&self) -> I80F48 {
        let bps = if self.initial_price_bps == 0 {
            5000u32
        } else {
            self.initial_price_bps as u32
        };
        I80F48::from_num(bps) / I80F48::from_num(10_000u32)
    }

    /// The outcome, or None while the market is open.
    pub fn get_outcome(&self) -> Option<Outcome> {
        match self.outcome {
            1 => Some(Outcome::Yes),
            2 => Some(Outcome::No),
            3 => Some(Outcome::Split),
            _ => None,
        }
    }

    pub fn set_outcome(&mut self, outcome: Outcome) {
        self.outcome = match outcome {
            Outcome::Yes => 1,
            Outcome::No => 2,
            Outcome::Split => 3,
        };
    }

    pub fn get_template(&self) -> Template {
        if self.template == 1 {
            Template::AboveMarketCap { threshold_lamports: self.threshold_lamports }
        } else {
            Template::UpOrDown
        }
    }

    /// Fee on the USDC leg: `amount * fee_bps / 10_000`, floored, in u128.
    pub fn fee_of(&self, amount: u64) -> u64 {
        ((amount as u128) * (self.fee_bps as u128) / 10_000u128) as u64
    }

    /// Trading window: open at `open_ts`, closed from the Cutoff (`end_ts`).
    pub fn is_trading(&self, now: i64) -> bool {
        now >= self.open_ts && now < self.end_ts
    }
}

// ============================================================================
// LpPosition — PDA seeds: [b"lp", market.key(), owner.key()]
// ============================================================================

#[account]
pub struct LpPosition {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub shares: u128,
    pub collateral_deposited: u64,
    pub yes_per_share_checkpoint: u128,
    pub no_per_share_checkpoint: u128,
    pub bump: u8,
    /// Entry-side surplus owed to this LP (see `Market::unclaimed_excess_*`).
    pub excess_yes: u64,
    pub excess_no: u64,
}

impl LpPosition {
    pub const SEED: &'static [u8] = b"lp";
    /// 8 disc + owner + market + shares + collateral + 2 checkpoints + bump + 2 excess.
    pub const LEN: usize = 8 + 32 + 32 + 16 + 8 + 16 + 16 + 1 + 16;

    /// Credit an entry-side surplus to this position and to the market's
    /// unclaimed counters (so the solvency guard keeps counting it).
    pub fn credit_excess(&mut self, market: &mut Market, yes: u64, no: u64) {
        self.excess_yes = self.excess_yes.saturating_add(yes);
        self.excess_no = self.excess_no.saturating_add(no);
        market.unclaimed_excess_yes = market.unclaimed_excess_yes.saturating_add(yes);
        market.unclaimed_excess_no = market.unclaimed_excess_no.saturating_add(no);
    }

    /// Take (and zero) this position's surplus, releasing it from the market's
    /// unclaimed counters. Caller mints it (or pays it out post-resolution).
    pub fn take_excess(&mut self, market: &mut Market) -> (u64, u64) {
        let (yes, no) = (self.excess_yes, self.excess_no);
        self.excess_yes = 0;
        self.excess_no = 0;
        market.unclaimed_excess_yes = market.unclaimed_excess_yes.saturating_sub(yes);
        market.unclaimed_excess_no = market.unclaimed_excess_no.saturating_sub(no);
        (yes, no)
    }
}

/// Entry-side surplus of a deposit of `amount` that added `(dx, dy)` to the
/// reserves: the tokens the deposit backs but the pool does not hold. Floored
/// so the credited surplus never exceeds the real backing.
pub fn deposit_excess(amount: u64, dx: I80F48, dy: I80F48) -> (u64, u64) {
    let a = I80F48::from_num(amount);
    let side = |d: I80F48| (a - d).max(I80F48::ZERO).to_num::<u64>();
    (side(dx), side(dy))
}

/// LP shares minted by a follow-up deposit that adds `l_zero_increment` to a
/// pool of `total_shares` over `old_l_zero`: proportional to the L_0 it adds,
/// so the L_0 backing each share (and thus every LP's slice of the reserves)
/// is unchanged. NOT 1 share per USDC: once trades skew the pool, its max
/// reserve per share drifts from 1 and 1:1 minting let a deposit + immediate
/// withdraw skim the existing LPs. Floored (favours existing LPs).
pub fn shares_for_l_zero_increment(
    total_shares: I80F48,
    old_l_zero: I80F48,
    l_zero_increment: I80F48,
) -> Result<I80F48> {
    require!(old_l_zero > I80F48::ZERO, PmAmmError::InsufficientLiquidity);
    // Multiply first for precision; fall back to ratio-first on overflow.
    let shares = match total_shares.checked_mul(l_zero_increment) {
        Some(p) => p / old_l_zero,
        None => total_shares
            .checked_mul(l_zero_increment / old_l_zero)
            .ok_or(PmAmmError::MathOverflow)?,
    };
    require!(shares > I80F48::ZERO, PmAmmError::InvalidBudget);
    Ok(shares)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blank() -> Market {
        // SAFETY: every field is plain integers, bools and byte arrays; all-zero is valid.
        unsafe { core::mem::zeroed() }
    }

    #[test]
    fn test_q64_roundtrip() {
        let mut market = blank();

        // Test various values round-trip through u128 storage
        for val in [0.0, 1.0, 398.942, 1000.0, 0.001, 123456.789] {
            let fixed_val = I80F48::from_num(val);
            market.set_l_zero_fixed(fixed_val);
            let got = market.l_zero_fixed();
            assert_eq!(got, fixed_val, "Q64.64 roundtrip failed for {val}");
        }

        // Test reserves
        let x = I80F48::from_num(1328.895);
        let y = I80F48::from_num(47.343);
        market.set_reserve_yes_fixed(x);
        market.set_reserve_no_fixed(y);
        assert_eq!(market.reserve_yes_fixed(), x);
        assert_eq!(market.reserve_no_fixed(), y);

        // Test cum_per_share
        let c = I80F48::from_num(0.000001);
        market.set_cum_yes_per_share_fixed(c);
        assert_eq!(market.cum_yes_per_share_fixed(), c);
    }

    #[test]
    fn test_initial_price_fixed() {
        let mut market = blank();
        // 0 maps to 0.5 (legacy)
        let v0: f64 = market.initial_price_fixed().to_num();
        assert!((v0 - 0.5).abs() < 1e-12, "0 bps -> 0.5, got {v0}");
        // 1000 bps -> 0.10
        market.initial_price_bps = 1000;
        let v_lo: f64 = market.initial_price_fixed().to_num();
        assert!((v_lo - 0.1).abs() < 1e-12);
        // 9000 bps -> 0.90
        market.initial_price_bps = 9000;
        let v_hi: f64 = market.initial_price_fixed().to_num();
        assert!((v_hi - 0.9).abs() < 1e-12);
        // 714 bps -> 0.0714 (useful for 14-leg multi-outcome seed)
        market.initial_price_bps = 714;
        let v_14: f64 = market.initial_price_fixed().to_num();
        assert!((v_14 - 0.0714).abs() < 1e-12);
    }

    #[test]
    fn test_deposit_excess_backs_every_token_at_70pct() {
        // 100 USDC at 70%: pool holds ~26.63 YES + 100 NO. Without the fix the
        // ~73.37 USDC above the YES side is claimable by no token.
        let d = 100_000_000u64;
        let (x, y) = launch_reserves(d, 7000, 3600);
        let (ex, ey) = deposit_excess(d, x, y);
        let yes_total = x.to_num::<u64>() + ex;
        let no_total = y.to_num::<u64>() + ey;
        assert!(ex > 73_000_000 && ex < 73_700_000, "excess_yes={ex}");
        assert!(
            ey <= 1,
            "NO side is the calibrated max side, excess_no={ey}"
        );
        // Each side's claims (reserve + surplus) equal the deposit to the lamport.
        assert!(
            d - yes_total <= 1 && yes_total <= d,
            "yes claims {yes_total}"
        );
        assert!(d - no_total <= 1 && no_total <= d, "no claims {no_total}");
    }

    #[test]
    fn test_deposit_excess_zero_at_50pct_and_never_negative() {
        let d = 50_000_000u64;
        let (x, y) = launch_reserves(d, 5000, 3600);
        let (ex, ey) = deposit_excess(d, x, y);
        assert!(ex <= 1 && ey <= 1, "50/50 has no surplus ({ex}, {ey})");
        // Reserve increments above the amount (rounding) clamp to 0, never wrap.
        let over = I80F48::from_num(d + 5);
        assert_eq!(deposit_excess(d, over, over), (0, 0));
    }

    #[test]
    fn test_lp_excess_credit_and_take_keep_market_counters_in_sync() {
        let mut m: Market = unsafe { core::mem::zeroed() };
        let mut lp: LpPosition = unsafe { core::mem::zeroed() };
        lp.credit_excess(&mut m, 70, 0);
        lp.credit_excess(&mut m, 5, 3);
        assert_eq!((lp.excess_yes, lp.excess_no), (75, 3));
        assert_eq!((m.unclaimed_excess_yes, m.unclaimed_excess_no), (75, 3));
        assert_eq!(lp.take_excess(&mut m), (75, 3));
        assert_eq!((lp.excess_yes, lp.excess_no), (0, 0));
        assert_eq!((m.unclaimed_excess_yes, m.unclaimed_excess_no), (0, 0));
        assert_eq!(lp.take_excess(&mut m), (0, 0), "second take is a no-op");
    }

    #[test]
    fn test_follow_up_shares_keep_l_zero_per_share() {
        let f = |v: f64| I80F48::from_num(v);
        // Doubling L_0 doubles the shares, whatever USDC it took to add it.
        let s = shares_for_l_zero_increment(f(50e6), f(1_000.0), f(1_000.0)).unwrap();
        assert_eq!(s, f(50e6));
        // L_0 per share is preserved (floored: the depositor never gets more).
        let (total, l0, inc) = (f(123_456_789.0), f(3_141.5), f(27.18));
        let s = shares_for_l_zero_increment(total, l0, inc).unwrap();
        let before: f64 = (l0 / total).to_num();
        let after: f64 = ((l0 + inc) / (total + s)).to_num();
        assert!(
            (after - before).abs() / before < 1e-12,
            "{before} vs {after}"
        );
        assert!(s <= total * inc / l0);
        // Huge pools take the overflow-safe path instead of failing.
        let big = shares_for_l_zero_increment(f(4e23), f(1e10), f(1e9)).unwrap();
        assert!((big.to_num::<f64>() / 4e22 - 1.0).abs() < 1e-9);
        assert!(shares_for_l_zero_increment(f(1.0), I80F48::ZERO, f(1.0)).is_err());
    }

    fn launch_reserves(deposit: u64, price_bps: u16, secs: i64) -> (I80F48, I80F48) {
        let price = I80F48::from_num(price_bps) / I80F48::from_num(10_000u16);
        let l0 = crate::pm_math::suggest_l_zero_for_max_reserve(deposit, secs, price).unwrap();
        let l_eff = crate::pm_math::l_effective(l0, secs).unwrap();
        crate::pm_math::reserves_from_price(price, l_eff).unwrap()
    }

    #[test]
    fn test_market_len_locks_the_layout() {
        // Anyone changing Market fields must update LEN: silent drift breaks the
        // dataSize filter the frontend uses.
        assert_eq!(Market::LEN, 600);
    }

    #[test]
    fn test_outcome_roundtrip_and_template() {
        let mut m = blank();
        assert_eq!(m.get_outcome(), None);
        for o in [Outcome::Yes, Outcome::No, Outcome::Split] {
            m.set_outcome(o);
            assert_eq!(m.get_outcome(), Some(o));
        }
        assert_eq!(m.get_template(), Template::UpOrDown);
        m.template = 1;
        m.threshold_lamports = 42;
        assert_eq!(m.get_template(), Template::AboveMarketCap { threshold_lamports: 42 });
    }

    #[test]
    fn test_trading_window_is_open_to_cutoff_exclusive() {
        let mut m = blank();
        m.open_ts = 100;
        m.end_ts = 200;
        assert!(!m.is_trading(99));
        assert!(m.is_trading(100));
        assert!(m.is_trading(199));
        assert!(!m.is_trading(200));
    }

    #[test]
    fn test_fee_of_floors_and_is_flat() {
        let mut m = blank();
        m.fee_bps = 500;
        assert_eq!(m.fee_of(1_000_000), 50_000);
        assert_eq!(m.fee_of(19), 0);
        assert_eq!(m.fee_of(u64::MAX), (u64::MAX as u128 * 500 / 10_000) as u64);
        m.fee_bps = 0;
        assert_eq!(m.fee_of(1_000_000), 0);
    }
}
