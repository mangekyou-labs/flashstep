//! Stateful property tests for solvency, run over random trade sequences in LiteSVM. This is
//! the in-repo stand-in for the Trident invariants (see docs in the ticket report): the same
//! properties, checked after every transaction instead of by a coverage-guided fuzzer.
//!
//! Properties: tokens are conserved (the fee never creates or destroys USDC); the vault
//! always covers the larger of the circulating YES and NO supplies; and once the market
//! settles, whatever the outcome, every holder's claim succeeds and the payouts together
//! never exceed what the vault held.
mod common;
use common::*;
use predict_fork::Outcome;
use proptest::prelude::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

#[derive(Debug, Clone)]
struct Op {
    actor: usize,
    kind: u8,
    /// Meaning depends on `kind`: USDC amount in tenths, or a percent of a balance.
    amt: u64,
    dt: i64,
}

fn op() -> impl Strategy<Value = Op> {
    (0usize..3, 0u8..9, 1u64..300, 0i64..30).prop_map(|(actor, kind, amt, dt)| Op {
        actor,
        kind,
        amt,
        dt,
    })
}

fn total_usdc(f: &Fx, users: &[&User]) -> u64 {
    users.iter().map(|u| f.balance(&u.usdc)).sum::<u64>()
        + f.balance(&f.vault)
        + f.balance(&f.fee_vault)
        + f.balance(&f.fee_recipient_usdc)
}

fn run(ops: Vec<Op>, outcome: u8) {
    let mut f = Fx::new();
    let lp = f.user(200 * USDC);
    let a = f.user(500 * USDC);
    let b = f.user(500 * USDC);
    let all = [&lp, &a, &b];
    let initial = total_usdc(&f, &all);
    let mut now = T0;
    f.at(now);
    f.deposit(&lp, 50 * USDC).unwrap();

    for o in ops {
        now = (now + o.dt).min(CUTOFF - 1);
        f.at(now);
        let u = all[o.actor];
        let _ = match o.kind {
            0 | 1 => f.swap(u, SwapDirection::UsdcToYes, o.amt * USDC / 10, 0),
            2 | 3 => f.swap(u, SwapDirection::UsdcToNo, o.amt * USDC / 10, 0),
            4 => f.swap(
                u,
                SwapDirection::YesToUsdc,
                f.balance(&u.yes) * (o.amt % 100 + 1) / 100,
                0,
            ),
            5 => f.swap(
                u,
                SwapDirection::NoToUsdc,
                f.balance(&u.no) * (o.amt % 100 + 1) / 100,
                0,
            ),
            6 => f.swap(
                u,
                SwapDirection::YesToNo,
                f.balance(&u.yes) * (o.amt % 100 + 1) / 100,
                0,
            ),
            7 => f.swap(
                u,
                SwapDirection::NoToYes,
                f.balance(&u.no) * (o.amt % 100 + 1) / 100,
                0,
            ),
            _ => f.deposit(u, (o.amt * USDC / 10).max(USDC)),
        };
        assert_eq!(total_usdc(&f, &all), initial, "USDC is conserved");
        let (ys, ns) = (f.supply(&f.yes_mint), f.supply(&f.no_mint));
        assert!(
            f.balance(&f.vault) >= ys.max(ns),
            "vault {} must cover the larger supply (yes {ys}, no {ns})",
            f.balance(&f.vault)
        );
    }

    // Settle by the outcome the case picked.
    f.at(END_PINNED);
    let (start, end) = match outcome {
        0 => (1_000, 2_000),
        1 => (2_000, 1_000),
        _ => (1_000, 1_000),
    };
    let (s, e) = f.put_readings(start, end);
    let k = Keypair::new();
    f.svm.airdrop(&k.pubkey(), 1_000_000_000).unwrap();
    f.settle_with(&k, s, e).unwrap();
    let want = [Outcome::Yes, Outcome::No, Outcome::Split][outcome as usize];
    assert_eq!(f.market_state().get_outcome(), Some(want));

    // Every holder's claim, LP residuals first, must succeed and be covered by the vault.
    let vault_before = f.balance(&f.vault);
    for u in all {
        let _ = f.claim_residuals(u); // fails harmlessly for a non-LP
    }
    let (ys, ns) = (f.supply(&f.yes_mint), f.supply(&f.no_mint));
    let mut paid = 0u64;
    for u in all {
        let before = f.balance(&u.usdc);
        let (y, n) = (f.balance(&u.yes), f.balance(&u.no));
        match f.claim(u) {
            Ok(_) => {}
            Err(e) => {
                let logs = e.meta.logs.join("\n");
                assert!(
                    (y == 0 && n == 0 && logs.contains("InsufficientBalance"))
                        || logs.contains("NothingToClaim"),
                    "claim failed for ({y} YES, {n} NO):\n{logs}"
                );
            }
        }
        let got = f.balance(&u.usdc) - before;
        let expect = match want {
            Outcome::Yes => y,
            Outcome::No => n,
            Outcome::Split => (y + n) / 2,
        };
        assert_eq!(got, expect, "payout for ({y} YES, {n} NO) under {want:?}");
        paid += got;
    }
    assert!(paid <= vault_before, "paid {paid} > vault {vault_before}");
    assert_eq!(f.balance(&f.vault), vault_before - paid);
    let _ = (ys, ns);
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 24, ..ProptestConfig::default() })]

    #[test]
    fn payouts_never_exceed_the_vault_under_any_outcome(
        ops in proptest::collection::vec(op(), 1..28),
        outcome in 0u8..3,
    ) {
        run(ops, outcome);
    }
}
