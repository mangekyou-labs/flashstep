//! Seam tests for the Predict fork, in LiteSVM. Needs `anchor build` first (loads
//! target/deploy/predict_fork.so).
mod common;
use common::*;
use predict_fork::{Outcome, Template};
use solana_keypair::Keypair;
use solana_signer::Signer;

const SEED: u64 = 50 * USDC;

/// A market seeded at the open by an LP, with one trader holding `usdc`.
fn seeded(usdc: u64) -> (Fx, User, User) {
    let mut f = Fx::new();
    let lp = f.user(SEED);
    let trader = f.user(usdc);
    f.at(T0);
    f.deposit(&lp, SEED).unwrap();
    (f, lp, trader)
}

#[test]
fn nobody_can_deposit_or_swap_before_the_open_time() {
    let mut f = Fx::new();
    let (lp, trader) = (f.user(SEED), f.user(10 * USDC));
    f.at(T0 - 1);
    expect_err(f.deposit(&lp, SEED), "MarketNotOpen");
    expect_err(
        f.swap(&trader, SwapDirection::UsdcToYes, USDC, 0),
        "MarketNotOpen",
    );
    f.at(T0);
    f.deposit(&lp, SEED).unwrap();
}

#[test]
fn trading_runs_to_the_cutoff_and_not_a_second_past_it() {
    let (mut f, lp, trader) = seeded(100 * USDC);
    let extra = f.user(10 * USDC);
    f.at(T0 + 1);
    f.swap(&trader, SwapDirection::UsdcToYes, 5 * USDC, 0)
        .unwrap();
    f.at(CUTOFF - 1);
    f.swap(&trader, SwapDirection::UsdcToNo, 5 * USDC, 0)
        .unwrap();
    f.at(CUTOFF);
    expect_err(
        f.swap(&trader, SwapDirection::UsdcToYes, USDC, 0),
        "CutoffPassed",
    );
    expect_err(
        f.swap(&trader, SwapDirection::YesToUsdc, 1_000, 0),
        "CutoffPassed",
    );
    expect_err(f.deposit(&extra, 10 * USDC), "CutoffPassed");
    f.at(CUTOFF + 25); // inside the end Reading's lookback
    expect_err(
        f.swap(&trader, SwapDirection::UsdcToYes, USDC, 0),
        "CutoffPassed",
    );
    let _ = lp;
}

#[test]
fn the_fee_is_flat_per_market_and_held_in_the_markets_own_fee_vault() {
    let (mut f, _lp, trader) = seeded(100 * USDC);
    f.at(T0 + 1);
    let before = f.balance(&f.vault);
    f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, 0)
        .unwrap();
    assert_eq!(
        f.balance(&f.fee_vault),
        500_000,
        "5% default of the USDC in"
    );
    assert_eq!(
        f.balance(&f.vault) - before,
        9_500_000,
        "only the net backs the vault"
    );
    assert_eq!(f.balance(&trader.usdc), 90 * USDC);
    assert_eq!(f.market_state().fee_bps, 500);
}

#[test]
fn a_market_can_set_its_own_fee_and_cannot_exceed_the_maximum() {
    let mut f = Fx::bare();
    let mut t = terms(&f);
    t.fee_bps = Some(1_001);
    expect_err(f.try_create(t), "FeeTooHigh");
    t.fee_bps = Some(200);
    f.try_create(t).unwrap();
    assert_eq!(f.market_state().fee_bps, 200);
    let (lp, trader) = (f.user(SEED), f.user(10 * USDC));
    f.at(T0);
    f.deposit(&lp, SEED).unwrap();
    f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, 0)
        .unwrap();
    assert_eq!(f.balance(&f.fee_vault), 200_000);
}

#[test]
fn min_output_is_enforced_net_of_the_fee_in_both_directions() {
    let (mut f, _lp, trader) = seeded(100 * USDC);
    f.at(T0 + 1);
    // Buying: the fee comes off the input, so the curve sees 9.5 USDC.
    let probe = {
        let mut c = f.svm.clone();
        std::mem::swap(&mut f.svm, &mut c);
        f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, 0)
            .unwrap();
        let got = f.balance(&trader.yes);
        std::mem::swap(&mut f.svm, &mut c);
        got
    };
    expect_err(
        f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, probe + 1),
        "SlippageExceeded",
    );
    f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, probe)
        .unwrap();
    assert_eq!(f.balance(&trader.yes), probe);

    // Selling: the fee comes off the output, and min_output is what the seller receives.
    let sell = probe / 2;
    let net = {
        let mut c = f.svm.clone();
        std::mem::swap(&mut f.svm, &mut c);
        let b = f.balance(&trader.usdc);
        f.swap(&trader, SwapDirection::YesToUsdc, sell, 0).unwrap();
        let got = f.balance(&trader.usdc) - b;
        std::mem::swap(&mut f.svm, &mut c);
        got
    };
    expect_err(
        f.swap(&trader, SwapDirection::YesToUsdc, sell, net + 1),
        "SlippageExceeded",
    );
    let b = f.balance(&trader.usdc);
    let fees = f.balance(&f.fee_vault);
    f.swap(&trader, SwapDirection::YesToUsdc, sell, net)
        .unwrap();
    assert_eq!(f.balance(&trader.usdc) - b, net);
    // The seller got 95% of the gross: net + fee = gross, and the fee is 5% of the gross.
    let fee_paid = f.balance(&f.fee_vault) - fees;
    assert_eq!(
        fee_paid,
        (net + fee_paid) * 5 / 100,
        "fee {fee_paid} on gross {}",
        net + fee_paid
    );
}

fn settle_and_get(f: &mut Fx, start: u64, end: u64) -> Outcome {
    f.at(END_PINNED);
    let (s, e) = f.put_readings(start, end);
    let anyone = Keypair::new();
    f.svm.airdrop(&anyone.pubkey(), 1_000_000_000).unwrap();
    f.settle_with(&anyone, s, e).unwrap();
    f.market_state().get_outcome().unwrap()
}

#[test]
fn a_higher_end_reading_pays_yes_a_dollar_a_share_and_no_nothing() {
    let (mut f, _lp, trader) = seeded(100 * USDC);
    let other = f.user(100 * USDC);
    f.at(T0 + 1);
    f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, 0)
        .unwrap();
    f.swap(&other, SwapDirection::UsdcToNo, 10 * USDC, 0)
        .unwrap();
    assert_eq!(settle_and_get(&mut f, 1_000, 1_001), Outcome::Yes);
    let yes = f.balance(&trader.yes);
    let b = f.balance(&trader.usdc);
    f.claim(&trader).unwrap();
    assert_eq!(f.balance(&trader.usdc) - b, yes, "1 USDC per YES share");
    let b = f.balance(&other.usdc);
    f.claim(&other).unwrap();
    assert_eq!(f.balance(&other.usdc), b, "NO is worthless");
}

#[test]
fn a_lower_end_reading_pays_no() {
    let (mut f, _lp, trader) = seeded(100 * USDC);
    f.at(T0 + 1);
    f.swap(&trader, SwapDirection::UsdcToNo, 10 * USDC, 0)
        .unwrap();
    assert_eq!(settle_and_get(&mut f, 1_000, 999), Outcome::No);
    let no = f.balance(&trader.no);
    let b = f.balance(&trader.usdc);
    f.claim(&trader).unwrap();
    assert_eq!(f.balance(&trader.usdc) - b, no);
}

#[test]
fn above_a_market_cap_compares_the_end_cap_with_the_threshold() {
    for (cap, want) in [
        (2_001u64, Outcome::Yes),
        (1_999, Outcome::No),
        (2_000, Outcome::Split),
    ] {
        let mut f = Fx::bare();
        let mut t = terms(&f);
        t.template = Template::AboveMarketCap {
            threshold_lamports: 2_000,
        };
        f.try_create(t).unwrap();
        f.at(END_PINNED);
        let rm = f.reading_market;
        let s = f.put_reading(rm, T0, 5, Some(2_500), false, true);
        let e = f.put_reading(rm, END_PINNED, 5, Some(cap), false, true);
        let k = f.creator.insecure_clone();
        f.settle_with(&k, s, e).unwrap();
        assert_eq!(f.market_state().get_outcome(), Some(want), "cap {cap}");
    }
}

#[test]
fn a_tie_is_a_split_and_pays_exactly_fifty_cents_a_share() {
    let (mut f, lp, trader) = seeded(100 * USDC);
    f.at(T0 + 1);
    f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, 0)
        .unwrap();
    assert_eq!(settle_and_get(&mut f, 1_000, 1_000), Outcome::Split);
    let yes = f.balance(&trader.yes);
    assert!(yes > 0);
    let b = f.balance(&trader.usdc);
    f.claim(&trader).unwrap();
    assert_eq!(f.balance(&trader.usdc) - b, yes / 2, "50 cents a share");
    // A pair holder, the LP's residuals included, is paid exactly 1 USDC per pair.
    f.claim_residuals(&lp).unwrap();
    let (y, n) = (f.balance(&lp.yes), f.balance(&lp.no));
    let b = f.balance(&lp.usdc);
    f.claim(&lp).unwrap();
    assert_eq!(f.balance(&lp.usdc) - b, (y + n) / 2);
}

#[test]
fn thin_data_at_either_end_is_a_split_whatever_the_prices() {
    for (start_thin, end_thin) in [(true, false), (false, true), (true, true)] {
        let mut f = Fx::new();
        f.at(END_PINNED);
        let rm = f.reading_market;
        let s = f.put_reading(rm, T0, 1_000, Some(1), start_thin, true);
        let e = f.put_reading(rm, END_PINNED, 2_000, Some(1), end_thin, true);
        let k = f.creator.insecure_clone();
        f.settle_with(&k, s, e).unwrap();
        assert_eq!(f.market_state().get_outcome(), Some(Outcome::Split));
    }
}

#[test]
fn settle_reads_only_the_readings_programs_accounts_for_this_market_and_time() {
    let mut f = Fx::new();
    let k = f.creator.insecure_clone();
    let rm = f.reading_market;
    let s = f.put_reading(rm, T0, 1_000, Some(1), false, true);

    // Too early: the end Reading's time hasn't come.
    f.at(END_PINNED - 1);
    let e = f.put_reading(rm, END_PINNED, 2_000, Some(1), false, true);
    expect_err(f.settle_with(&k, s, e), "TooEarlyToSettle");
    f.at(END_PINNED);

    // Not finalized.
    let unfinal = f.put_reading(rm, END_PINNED, 2_000, Some(1), false, false);
    expect_err(f.settle_with(&k, s, unfinal), "ReadingNotFinalized");

    // Another market's Reading.
    let other = f.put_reading(Pk::new_unique(), END_PINNED, 2_000, Some(1), false, true);
    expect_err(f.settle_with(&k, s, other), "WrongReading");

    // The right market, the wrong pinned time (the start Reading in the end slot).
    expect_err(f.settle_with(&k, s, s), "WrongReading");

    // A byte-for-byte copy of a good Reading at an address that isn't its PDA.
    let good = f.svm.get_account(&e).unwrap();
    let fake = Pk::new_unique();
    f.svm.set_account(fake, good).unwrap();
    expect_err(f.settle_with(&k, s, fake), "WrongReading");

    // The same bytes owned by another program fail Anchor's owner check.
    let mut stolen = f.svm.get_account(&e).unwrap();
    stolen.owner = anchor_lang::system_program::ID;
    f.svm.set_account(e, stolen).unwrap();
    expect_err(f.settle_with(&k, s, e), "AccountOwnedByWrongProgram");

    // Nothing settled through any of that.
    assert!(!f.market_state().resolved);
}

#[test]
fn a_settled_market_cannot_be_settled_again() {
    let mut f = Fx::new();
    assert_eq!(settle_and_get(&mut f, 1_000, 1_001), Outcome::Yes);
    let (s, e) = f.put_readings(1_000, 500);
    let k = f.creator.insecure_clone();
    expect_err(f.settle_with(&k, s, e), "MarketAlreadyResolved");
    assert_eq!(f.market_state().get_outcome(), Some(Outcome::Yes));
}

#[test]
fn anyone_can_call_split_only_24_hours_after_the_end_reading() {
    let (mut f, _lp, trader) = seeded(100 * USDC);
    f.at(T0 + 1);
    f.swap(&trader, SwapDirection::UsdcToNo, 10 * USDC, 0)
        .unwrap();
    let stranger = Keypair::new();
    f.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    f.at(END_PINNED + 24 * 3600 - 1);
    expect_err(f.call_split(&stranger), "NotExpired");
    f.at(END_PINNED + 24 * 3600);
    f.call_split(&stranger).unwrap();
    assert_eq!(f.market_state().get_outcome(), Some(Outcome::Split));
    let no = f.balance(&trader.no);
    let b = f.balance(&trader.usdc);
    f.claim(&trader).unwrap();
    assert_eq!(f.balance(&trader.usdc) - b, no / 2);
    // Settling after the fact can't undo it.
    let (s, e) = f.put_readings(1, 2);
    expect_err(f.settle_with(&stranger, s, e), "MarketAlreadyResolved");
}

#[test]
fn split_cannot_end_a_market_that_settled_and_settle_beats_it_inside_the_window() {
    let mut f = Fx::new();
    assert_eq!(settle_and_get(&mut f, 1, 2), Outcome::Yes);
    f.at(END_PINNED + 24 * 3600);
    let k = f.creator.insecure_clone();
    expect_err(f.call_split(&k), "MarketAlreadyResolved");
}

#[test]
fn fees_sweep_to_the_recipient_only_once_the_market_has_settled() {
    let (mut f, _lp, trader) = seeded(100 * USDC);
    f.at(T0 + 1);
    f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, 0)
        .unwrap();
    let anyone = Keypair::new();
    f.svm.airdrop(&anyone.pubkey(), 1_000_000_000).unwrap();
    expect_err(f.sweep(&anyone), "MarketNotResolved");
    settle_and_get(&mut f, 1, 2);
    f.sweep(&anyone).unwrap();
    assert_eq!(f.balance(&f.fee_recipient_usdc), 500_000);
    assert_eq!(f.balance(&f.fee_vault), 0);
}

#[test]
fn no_report_or_resolve_path_exists() {
    let idl = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../target/idl/predict_fork.json"
    ))
    .expect("run `anchor build` first");
    let idl: serde_json::Value = serde_json::from_str(&idl).unwrap();
    let names: Vec<&str> = idl["instructions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["name"].as_str().unwrap())
        .collect();
    for n in &names {
        assert!(
            !n.contains("report") && !n.contains("resolve"),
            "instruction {n} is a report path"
        );
    }
    assert!(names.contains(&"settle") && names.contains(&"split"));
}

#[test]
fn compute_units_are_recorded() {
    let (mut f, lp, trader) = seeded(100 * USDC);
    f.at(T0 + 1);
    f.swap(&trader, SwapDirection::UsdcToYes, 10 * USDC, 0)
        .unwrap();
    f.swap(&trader, SwapDirection::UsdcToNo, 5 * USDC, 0)
        .unwrap();
    let half = f.balance(&trader.yes) / 2;
    f.swap(&trader, SwapDirection::YesToUsdc, half, 0).unwrap();
    f.swap(&trader, SwapDirection::YesToNo, half / 2, 0)
        .unwrap();
    settle_and_get(&mut f, 1, 2);
    f.claim_residuals(&lp).unwrap();
    f.claim(&trader).unwrap();
    f.sweep(&trader.kp).unwrap();
    for (label, cu) in &f.cus {
        println!("CU {label} {cu}");
    }
    let max = |l: &str| {
        f.cus
            .iter()
            .filter(|(n, _)| *n == l)
            .map(|(_, c)| *c)
            .max()
            .unwrap()
    };
    assert!(max("swap") < 600_000, "swap CU {}", max("swap"));
    assert!(max("deposit_liquidity") < 600_000);
    assert!(max("settle") < 100_000);
}

#[test]
fn the_trader_gets_the_payout_and_a_different_sponsor_gets_its_token_account_rent_back() {
    use anchor_spl::{
        associated_token::{get_associated_token_address, spl_associated_token_account},
        token::spl_token::{self, instruction::AuthorityType},
    };
    use litesvm::LiteSVM;
    use solana_message::{v0, VersionedMessage};
    use solana_transaction::versioned::VersionedTransaction;

    let (mut f, _lp, mut trader) = seeded(100 * USDC);
    let sponsor = Keypair::new();
    f.svm.airdrop(&sponsor.pubkey(), 100_000_000).unwrap();
    let sponsor_usdc = Pk::new_unique();
    f.svm
        .set_account(
            sponsor_usdc,
            token_account(f.collateral, sponsor.pubkey(), 0),
        )
        .unwrap();
    let trader_key = trader.kp.pubkey();
    trader.yes = get_associated_token_address(&trader_key, &f.yes_mint);
    let create = spl_associated_token_account::instruction::create_associated_token_account(
        &sponsor.pubkey(),
        &trader_key,
        &f.yes_mint,
        &spl_token::ID,
    );
    let set_close = spl_token::instruction::set_authority(
        &spl_token::ID,
        &trader.yes,
        Some(&sponsor.pubkey()),
        AuthorityType::CloseAccount,
        &trader.kp.pubkey(),
        &[],
    )
    .unwrap();
    let send_sponsored = |svm: &mut LiteSVM, instructions: &[solana_instruction::Instruction]| {
        svm.expire_blockhash();
        let message =
            v0::Message::try_compile(&sponsor.pubkey(), instructions, &[], svm.latest_blockhash())
                .unwrap();
        let tx =
            VersionedTransaction::try_new(VersionedMessage::V0(message), &[&sponsor, &trader.kp])
                .unwrap();
        svm.send_transaction(tx).unwrap()
    };
    let fee = 10_000;
    let pay = spl_token::instruction::transfer(
        &spl_token::ID,
        &trader.usdc,
        &sponsor_usdc,
        &trader_key,
        &[],
        fee,
    )
    .unwrap();
    let swap = f.swap_ix(&trader, SwapDirection::UsdcToYes, 5 * USDC, 0);
    let sponsor_start = f.svm.get_balance(&sponsor.pubkey()).unwrap();
    let trader_start = f.svm.get_balance(&trader_key).unwrap();
    let trade = send_sponsored(&mut f.svm, &[cu_limit(), create, set_close, swap, pay]);
    let rent = f.svm.get_balance(&trader.yes).unwrap();
    assert_eq!(
        f.svm.get_balance(&sponsor.pubkey()).unwrap(),
        sponsor_start - rent - trade.fee
    );
    assert_eq!(f.svm.get_balance(&trader_key).unwrap(), trader_start);
    assert_eq!(f.balance(&sponsor_usdc), fee);
    assert_eq!(f.balance(&trader.usdc), 95 * USDC - fee);
    assert_eq!(settle_and_get(&mut f, 100, 110), Outcome::Yes);

    let claim = f.claim_ix(&trader);
    let close = spl_token::instruction::close_account(
        &spl_token::ID,
        &trader.yes,
        &sponsor.pubkey(),
        &sponsor.pubkey(),
        &[],
    )
    .unwrap();
    let own_rent = f.svm.get_balance(&trader.no).unwrap();
    let sponsor_before = f.svm.get_balance(&sponsor.pubkey()).unwrap();
    let trader_before = f.svm.get_balance(&trader.kp.pubkey()).unwrap();
    let (usdc_before, payout) = (f.balance(&trader.usdc), f.balance(&trader.yes));
    let result = send_sponsored(&mut f.svm, &[claim, close]);

    assert_eq!(f.balance(&trader.usdc), usdc_before + payout);
    assert_eq!(f.svm.get_balance(&trader.yes).unwrap_or(0), 0);
    assert_eq!(f.svm.get_balance(&trader.no).unwrap_or(0), 0);
    assert_eq!(
        f.svm.get_balance(&trader.kp.pubkey()).unwrap(),
        trader_before + own_rent
    );
    assert_eq!(
        f.svm.get_balance(&sponsor.pubkey()).unwrap(),
        sponsor_before + rent - result.fee
    );
}
