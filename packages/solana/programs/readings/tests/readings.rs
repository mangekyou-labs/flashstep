//! LiteSVM seam tests: the Readings program as its callers (the Crank, anyone finalizing,
//! the Squads vault) drive it. Needs `anchor build` first (reads target/deploy/readings.so).
//! Venue, mint and Pyth accounts are crafted byte-for-byte from the live Pump.fun, PumpSwap
//! and Pyth layouts; the fork test (tests/fork) proves those layouts against mainnet.
use {
    anchor_lang::{
        solana_program::instruction::{AccountMeta, Instruction},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    litesvm::{types::TransactionResult, LiteSVM},
    readings::{
        state::{GlobalConfig, Reading, SampleLog},
        venue::*,
    },
    solana_account::Account,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

type Pk = anchor_lang::prelude::Pubkey;

const T: i64 = 1_800_000_000; // the pinned time of the test Readings
const DECIMALS: u8 = 6;

struct Env {
    svm: LiteSVM,
    authority: Keypair,
    crank: Keypair,
    mint: Pk,
    market: Pk,
}

fn pid() -> Pk {
    readings::id()
}
fn config_pda() -> Pk {
    Pk::find_program_address(&[b"config"], &pid()).0
}
fn reading_pda(market: &Pk, t: i64) -> Pk {
    Pk::find_program_address(&[b"reading", market.as_ref(), &t.to_le_bytes()], &pid()).0
}
fn log_pda(reading: &Pk) -> Pk {
    Pk::find_program_address(&[b"samples", reading.as_ref()], &pid()).0
}

fn set_clock(svm: &mut LiteSVM, slot: u64, ts: i64) {
    svm.set_sysvar(&Clock { slot, unix_timestamp: ts, ..Default::default() });
}

fn send(svm: &mut LiteSVM, payer: &Keypair, ixs: &[Instruction]) -> TransactionResult {
    svm.expire_blockhash();
    let msg = Message::new_with_blockhash(ixs, Some(&payer.pubkey()), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[payer]).unwrap();
    svm.send_transaction(tx)
}

fn ix<D: InstructionData, A: ToAccountMetas>(data: D, accounts: A) -> Instruction {
    Instruction::new_with_bytes(pid(), &data.data(), accounts.to_account_metas(None))
}

fn put(svm: &mut LiteSVM, key: Pk, owner: Pk, data: Vec<u8>) {
    svm.set_account(key, Account { lamports: 10_000_000, data, owner, executable: false, rent_epoch: 0 })
        .unwrap();
}

fn mint_data(supply: u64, revoked: bool) -> Vec<u8> {
    let mut d = vec![0u8; 82];
    if !revoked {
        d[0..4].copy_from_slice(&1u32.to_le_bytes());
    }
    d[36..44].copy_from_slice(&supply.to_le_bytes());
    d[44] = DECIMALS;
    d[45] = 1; // initialized
    d
}

fn curve_data(vt: u64, vq: u64, complete: bool, mayhem: bool) -> Vec<u8> {
    let mut d = vec![0u8; 8 + 150];
    d[..8].copy_from_slice(&[23, 183, 248, 55, 96, 216, 172, 96]);
    d[8..16].copy_from_slice(&vt.to_le_bytes());
    d[16..24].copy_from_slice(&vq.to_le_bytes());
    d[48] = complete as u8;
    d[81] = mayhem as u8;
    d
}

fn pool_data(base_mint: &Pk, base_vault: &Pk, quote_vault: &Pk, virtual_quote: i128) -> Vec<u8> {
    let mut d = vec![0u8; 8 + 300];
    d[..8].copy_from_slice(&[241, 154, 109, 4, 17, 177, 109, 188]);
    d[43..75].copy_from_slice(base_mint.as_ref());
    d[75..107].copy_from_slice(WSOL_MINT.as_ref());
    d[139..171].copy_from_slice(base_vault.as_ref());
    d[171..203].copy_from_slice(quote_vault.as_ref());
    d[245..261].copy_from_slice(&virtual_quote.to_le_bytes());
    d
}

fn token_acct(amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d
}

fn pyth_data(feed: [u8; 32], price: i64, publish_time: i64, verified: bool) -> Vec<u8> {
    let mut d = vec![0u8; 8 + 32];
    d[..8].copy_from_slice(&[34, 241, 35, 99, 157, 126, 244, 205]);
    d.push(if verified { 1 } else { 0 });
    if !verified {
        d.push(3);
    }
    d.extend_from_slice(&feed);
    d.extend_from_slice(&price.to_le_bytes());
    d.extend_from_slice(&1_000u64.to_le_bytes()); // conf
    d.extend_from_slice(&(-8i32).to_le_bytes());
    d.extend_from_slice(&publish_time.to_le_bytes());
    d.extend_from_slice(&(publish_time - 1).to_le_bytes());
    d.extend_from_slice(&[0u8; 16]); // ema
    d.extend_from_slice(&0u64.to_le_bytes()); // posted slot
    d
}

fn env() -> Env {
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/readings.so"));
    svm.add_program(pid(), bytes).unwrap();
    let (authority, crank) = (Keypair::new(), Keypair::new());
    for k in [&authority, &crank] {
        svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
    }
    let mint = Pk::new_unique();
    put(&mut svm, mint, TOKEN_PROGRAM, mint_data(1_000_000_000_000_000, true));
    let mut e = Env { svm, authority, crank, mint, market: Pk::new_unique() };
    let init = ix(
        readings::instruction::InitializeConfig { authority: e.authority.pubkey() },
        readings::accounts::InitializeConfig {
            payer: e.authority.pubkey(),
            config: config_pda(),
            system_program: anchor_lang::system_program::ID,
        },
    );
    send(&mut e.svm, &e.authority.insecure_clone(), &[init]).unwrap();
    e.set_crank(e.crank.pubkey(), true).unwrap();
    e
}

impl Env {
    fn set_crank(&mut self, key: Pk, allowed: bool) -> TransactionResult {
        let i = ix(
            readings::instruction::SetCrank { key, allowed },
            readings::accounts::SetCrank { authority: self.authority.pubkey(), config: config_pda() },
        );
        send(&mut self.svm, &self.authority.insecure_clone(), &[i])
    }

    fn open_ix(&self, signer: &Keypair, market: Pk, t: i64) -> Instruction {
        let reading = reading_pda(&market, t);
        ix(
            readings::instruction::OpenReading { market, pinned_at: t },
            readings::accounts::OpenReading {
                crank: signer.pubkey(),
                config: config_pda(),
                mint: self.mint,
                reading,
                log: log_pda(&reading),
                system_program: anchor_lang::system_program::ID,
            },
        )
    }

    fn open(&mut self) -> TransactionResult {
        let (c, i) = (self.crank.insecure_clone(), self.open_ix(&self.crank, self.market, T));
        send(&mut self.svm, &c, &[i])
    }

    fn sample_ix(&self, signer: &Keypair, venue: Pk, extra: &[Pk]) -> Instruction {
        let reading = reading_pda(&self.market, T);
        let mut i = ix(
            readings::instruction::RecordSample {},
            readings::accounts::RecordSample {
                crank: signer.pubkey(),
                config: config_pda(),
                reading,
                log: log_pda(&reading),
                mint: self.mint,
                venue,
            },
        );
        i.accounts.extend(extra.iter().map(|k| AccountMeta::new_readonly(*k, false)));
        i
    }

    /// A Sample at (slot, ts) from the bonding curve.
    fn sample_curve(&mut self, slot: u64, ts: i64) -> TransactionResult {
        set_clock(&mut self.svm, slot, ts);
        let (c, i) = (self.crank.insecure_clone(), self.sample_ix(&self.crank, curve_address(&self.mint), &[]));
        send(&mut self.svm, &c, &[i])
    }

    fn finalize_ix(&self, pyth: Pk) -> Instruction {
        let reading = reading_pda(&self.market, T);
        ix(
            readings::instruction::FinalizeReading {},
            readings::accounts::FinalizeReading { reading, log: log_pda(&reading), mint: self.mint, pyth },
        )
    }

    /// Posts a good Pyth update at T and finalizes at `now`.
    fn finalize(&mut self, now: i64) -> TransactionResult {
        let pyth = Pk::new_unique();
        put(&mut self.svm, pyth, PYTH_RECEIVER, pyth_data(PYTH_SOL_USD_FEED, 15_000_000_000, T, true));
        set_clock(&mut self.svm, 10_000, now);
        let (c, i) = (self.crank.insecure_clone(), self.finalize_ix(pyth));
        send(&mut self.svm, &c, &[i])
    }

    fn reading(&self) -> Reading {
        let a = self.svm.get_account(&reading_pda(&self.market, T)).unwrap();
        Reading::try_deserialize(&mut a.data.as_slice()).unwrap()
    }

    fn log(&self) -> Option<SampleLog> {
        let a = self.svm.get_account(&log_pda(&reading_pda(&self.market, T)))?;
        SampleLog::try_deserialize(&mut a.data.as_slice()).ok()
    }

    fn set_curve(&mut self, vq: u64, complete: bool) {
        put(&mut self.svm, curve_address(&self.mint), PUMP_PROGRAM, curve_data(1_073_000_000_000_000, vq, complete, false));
    }
}

fn failed_with(r: TransactionResult, name: &str) {
    let e = r.expect_err("expected the transaction to fail");
    let logs = e.meta.logs.join("\n");
    assert!(logs.contains(name), "expected {name} in logs:\n{logs}");
}

/// A full lookback: one Sample a second for 31 s, curve quote 30e9..=60e9 lamports.
fn fill_lookback(e: &mut Env) {
    for i in 0..=30u64 {
        e.set_curve(30_000_000_000 + i * 1_000_000_000, false);
        e.sample_curve(1_000 + i, T - 30 + i as i64).unwrap();
    }
}

#[test]
fn only_the_authority_changes_the_allowlist_and_every_change_emits_an_event() {
    let mut e = env();
    let key = Pk::new_unique();
    // the crank is not the authority
    let i = ix(
        readings::instruction::SetCrank { key, allowed: true },
        readings::accounts::SetCrank { authority: e.crank.pubkey(), config: config_pda() },
    );
    let c = e.crank.insecure_clone();
    failed_with(send(&mut e.svm, &c, &[i]), "NotAuthority");

    let add = e.set_crank(key, true).unwrap();
    assert!(add.logs.iter().any(|l| l.starts_with("Program data:")), "add emits CrankChanged");
    let rm = e.set_crank(key, false).unwrap();
    assert!(rm.logs.iter().any(|l| l.starts_with("Program data:")), "remove emits CrankChanged");
    let a = e.svm.get_account(&config_pda()).unwrap();
    let cfg = GlobalConfig::try_deserialize(&mut a.data.as_slice()).unwrap();
    assert!(cfg.cranks.contains(&e.crank.pubkey()) && !cfg.cranks.contains(&key));
}

#[test]
fn only_allowlisted_keys_write_samples() {
    let mut e = env();
    e.open().unwrap();
    e.set_curve(30_000_000_000, false);
    set_clock(&mut e.svm, 1_000, T - 10);
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let i = e.sample_ix(&stranger, curve_address(&e.mint), &[]);
    failed_with(send(&mut e.svm, &stranger, &[i]), "NotCrank");
    assert_eq!(e.log().unwrap().samples.len(), 0);

    // a stranger can't open a Reading either
    let i = e.open_ix(&stranger, Pk::new_unique(), T);
    failed_with(send(&mut e.svm, &stranger, &[i]), "NotCrank");

    // removing the crank stops its writes
    let k = e.crank.pubkey();
    e.set_crank(k, false).unwrap();
    let (c, i) = (e.crank.insecure_clone(), e.sample_ix(&e.crank, curve_address(&e.mint), &[]));
    failed_with(send(&mut e.svm, &c, &[i]), "NotCrank");
}

#[test]
fn a_duplicate_slot_is_dropped_without_an_error() {
    let mut e = env();
    e.open().unwrap();
    e.set_curve(30_000_000_000, false);
    e.sample_curve(1_000, T - 10).unwrap();
    // the other host's copy, same slot, even with a different price: success, nothing added
    e.set_curve(99_000_000_000, false);
    e.sample_curve(1_000, T - 10).unwrap();
    // an earlier slot is also dropped
    e.sample_curve(999, T - 11).unwrap();
    let log = e.log().unwrap();
    assert_eq!(log.samples.len(), 1);
    assert_eq!(log.samples[0].price, 27_958_993_476);
    e.sample_curve(1_001, T - 9).unwrap();
    assert_eq!(e.log().unwrap().samples.len(), 2);
}

#[test]
fn samples_outside_the_lookback_are_dropped() {
    let mut e = env();
    e.open().unwrap();
    e.set_curve(30_000_000_000, false);
    e.sample_curve(1_000, T - 31).unwrap();
    e.sample_curve(1_001, T + 1).unwrap();
    assert_eq!(e.log().unwrap().samples.len(), 0);
}

#[test]
fn the_reading_is_the_median_of_the_lookback_and_full_coverage_is_not_thin() {
    let mut e = env();
    e.open().unwrap();
    fill_lookback(&mut e);
    e.finalize(T).unwrap();
    let r = e.reading();
    assert!(r.finalized);
    assert_eq!((r.sample_count, r.empty_slices, r.thin), (31, 0, false));
    // 31 quotes 30e9..=60e9 on 1.073e15 base: the median is the 16th, quote 45e9:
    // 45e9 * 1e6 * 1e9 / 1.073e15 = 41_938_490_214
    assert_eq!(r.median_price, 41_938_490_214);
    // 1e9 tokens at 41.938490214 lamports each
    assert_eq!(r.market_cap_lamports, Some(41_938_490_214));
    // Pyth SOL/USD posted at the pinned time is stored beside the Reading
    assert_eq!((r.pyth_price, r.pyth_exponent, r.pyth_publish_time), (15_000_000_000, -8, T));
}

#[test]
fn too_few_samples_or_an_empty_slice_is_thin() {
    // 19 Samples spread over every slice
    let mut e = env();
    e.open().unwrap();
    e.set_curve(30_000_000_000, false);
    for i in 0..19u64 {
        e.sample_curve(1_000 + i, T - 30 + (i as i64 * 30) / 18).unwrap();
    }
    e.finalize(T).unwrap();
    let r = e.reading();
    assert_eq!((r.sample_count, r.empty_slices, r.thin), (19, 0, true));

    // 25 Samples, all in the first 20 s: last two slices empty
    let mut e = env();
    e.open().unwrap();
    e.set_curve(30_000_000_000, false);
    for i in 0..25u64 {
        e.sample_curve(1_000 + i, T - 30 + (i as i64 * 19) / 24).unwrap();
    }
    e.finalize(T).unwrap();
    let r = e.reading();
    assert_eq!((r.sample_count, r.empty_slices, r.thin), (25, 2, true));

    // no Samples at all
    let mut e = env();
    e.open().unwrap();
    e.finalize(T).unwrap();
    let r = e.reading();
    assert_eq!((r.sample_count, r.thin, r.median_price, r.market_cap_lamports), (0, true, 0, None));
}

#[test]
fn readings_are_write_once() {
    let mut e = env();
    e.open().unwrap();
    fill_lookback(&mut e);
    failed_with(e.finalize(T - 1), "TooEarly");
    e.finalize(T).unwrap();
    let before = e.reading().median_price;
    failed_with(e.finalize(T + 5), "AlreadyFinalized");
    // a late Sample is dropped, not an error, and changes nothing
    e.set_curve(99_000_000_000, false);
    e.sample_curve(20_000, T - 5).unwrap();
    assert_eq!(e.reading().median_price, before);
    // the same (market, time) cannot be opened again
    assert!(e.open().is_err());
}

#[test]
fn a_closed_log_refunds_rent_and_the_reading_cannot_be_reopened() {
    let mut e = env();
    e.open().unwrap();
    fill_lookback(&mut e);
    let reading = reading_pda(&e.market, T);
    let mk = |e: &Env| {
        ix(
            readings::instruction::CloseSamples {},
            readings::accounts::CloseSamples {
                crank: e.crank.pubkey(),
                config: config_pda(),
                reading,
                log: log_pda(&reading),
                opener: e.crank.pubkey(),
            },
        )
    };
    // not before finalizing
    let (c, i) = (e.crank.insecure_clone(), mk(&e));
    failed_with(send(&mut e.svm, &c, &[i]), "NotFinalized");
    e.finalize(T).unwrap();
    let rent = e.svm.get_account(&log_pda(&reading)).unwrap().lamports;
    let bal = e.svm.get_balance(&e.crank.pubkey()).unwrap();
    let (c, i) = (e.crank.insecure_clone(), mk(&e));
    send(&mut e.svm, &c, &[i]).unwrap();
    assert!(e.log().is_none(), "log is gone");
    assert!(e.svm.get_balance(&e.crank.pubkey()).unwrap() >= bal + rent - 10_000, "rent refunded");
    assert!(e.reading().samples_closed);
    // the result stays and can't be overwritten by reopening with other Samples
    let kept = e.reading().median_price;
    assert!(e.open().is_err());
    e.set_curve(99_000_000_000, false);
    e.sample_curve(30_000, T - 1).unwrap_err(); // no log to write into
    assert_eq!(e.reading().median_price, kept);
}

#[test]
fn side_pools_and_foreign_venues_are_rejected() {
    let mut e = env();
    e.open().unwrap();
    set_clock(&mut e.svm, 1_000, T - 10);
    let (bv, qv) = (Pk::new_unique(), Pk::new_unique());
    put(&mut e.svm, bv, TOKEN_PROGRAM, token_acct(1_000_000_000_000));
    put(&mut e.svm, qv, TOKEN_PROGRAM, token_acct(80_000_000_000));
    // a perfectly valid pool for this mint, but made by someone else: not at the canonical address
    let side = Pk::new_unique();
    put(&mut e.svm, side, PUMP_AMM_PROGRAM, pool_data(&e.mint, &bv, &qv, 0));
    let (c, i) = (e.crank.insecure_clone(), e.sample_ix(&e.crank, side, &[bv, qv]));
    failed_with(send(&mut e.svm, &c, &[i]), "NotCanonicalVenue");
    // the canonical address but owned by another program
    let canon = canonical_pool_address(&e.mint);
    put(&mut e.svm, canon, Pk::new_unique(), pool_data(&e.mint, &bv, &qv, 0));
    let (c, i) = (e.crank.insecure_clone(), e.sample_ix(&e.crank, canon, &[bv, qv]));
    failed_with(send(&mut e.svm, &c, &[i]), "NotCanonicalVenue");
    // canonical pool whose vaults aren't the ones passed
    put(&mut e.svm, canon, PUMP_AMM_PROGRAM, pool_data(&e.mint, &bv, &qv, 0));
    let other = Pk::new_unique();
    put(&mut e.svm, other, TOKEN_PROGRAM, token_acct(1));
    let (c, i) = (e.crank.insecure_clone(), e.sample_ix(&e.crank, canon, &[other, qv]));
    failed_with(send(&mut e.svm, &c, &[i]), "BadVenue");
    // a Mayhem curve gets no market
    put(&mut e.svm, curve_address(&e.mint), PUMP_PROGRAM, curve_data(1_073_000_000_000_000, 30_000_000_000, false, true));
    let (c, i) = (e.crank.insecure_clone(), e.sample_ix(&e.crank, curve_address(&e.mint), &[]));
    failed_with(send(&mut e.svm, &c, &[i]), "BadVenue");
    assert_eq!(e.log().unwrap().samples.len(), 0);
}

#[test]
fn a_live_mint_authority_gives_no_market_cap() {
    let mut e = env();
    put(&mut e.svm, e.mint, TOKEN_PROGRAM, mint_data(1_000_000_000_000_000, false));
    e.open().unwrap();
    fill_lookback(&mut e);
    e.finalize(T).unwrap();
    let r = e.reading();
    assert!(!r.mint_authority_revoked);
    assert_eq!(r.market_cap_lamports, None);
    assert_eq!(r.median_price, 41_938_490_214, "the price Reading itself still exists");
}

#[test]
fn one_market_carries_across_graduation() {
    let mut e = env();
    e.open().unwrap();
    // 0-9 s: on the curve
    for i in 0..10u64 {
        e.set_curve(30_000_000_000, false);
        e.sample_curve(1_000 + i, T - 30 + i as i64).unwrap();
    }
    // 10-14 s: curve complete, pool not migrated yet: the gap records nothing
    for i in 10..15u64 {
        e.set_curve(30_000_000_000, true);
        e.sample_curve(1_000 + i, T - 30 + i as i64).unwrap();
    }
    assert_eq!(e.log().unwrap().samples.len(), 10);
    // 15-30 s: the canonical pool. Effective quote = vault 60e9 + virtual -30e9 = 30e9 on
    // 1.073e15 base units, the same price the curve showed.
    let (bv, qv) = (Pk::new_unique(), Pk::new_unique());
    put(&mut e.svm, bv, TOKEN_PROGRAM, token_acct(1_073_000_000_000_000));
    put(&mut e.svm, qv, TOKEN_PROGRAM, token_acct(60_000_000_000));
    let canon = canonical_pool_address(&e.mint);
    put(&mut e.svm, canon, PUMP_AMM_PROGRAM, pool_data(&e.mint, &bv, &qv, -30_000_000_000));
    for i in 15..=30u64 {
        set_clock(&mut e.svm, 1_000 + i, T - 30 + i as i64);
        let (c, ixn) = (e.crank.insecure_clone(), e.sample_ix(&e.crank, canon, &[bv, qv]));
        send(&mut e.svm, &c, &[ixn]).unwrap();
    }
    e.finalize(T).unwrap();
    let r = e.reading();
    assert_eq!(r.sample_count, 26);
    assert_eq!(r.median_price, 27_958_993_476);
    // the gap is seconds 10-14 of the lookback: all of slice 2, so the Reading is thin
    assert_eq!((r.empty_slices, r.thin), (1, true));
}

#[test]
fn pyth_must_be_a_verified_sol_usd_update_near_the_pinned_time() {
    let mut e = env();
    e.open().unwrap();
    fill_lookback(&mut e);
    set_clock(&mut e.svm, 10_000, T);
    let cases: [(Pk, Vec<u8>, &str); 4] = [
        (PYTH_RECEIVER, pyth_data([7; 32], 1, T, true), "BadPyth"),              // wrong feed
        (PYTH_RECEIVER, pyth_data(PYTH_SOL_USD_FEED, 1, T, false), "BadPyth"),   // partially verified
        (Pk::new_unique(), pyth_data(PYTH_SOL_USD_FEED, 1, T, true), "BadPyth"), // forged owner
        (PYTH_RECEIVER, pyth_data(PYTH_SOL_USD_FEED, 1, T - 600, true), "StalePyth"),
    ];
    for (owner, data, want) in cases {
        let k = Pk::new_unique();
        put(&mut e.svm, k, owner, data);
        let (c, i) = (e.crank.insecure_clone(), e.finalize_ix(k));
        failed_with(send(&mut e.svm, &c, &[i]), want);
    }
    assert!(!e.reading().finalized);
}
