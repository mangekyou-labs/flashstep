//! Streamer-signed markets, in LiteSVM. Needs `anchor build` first.
//!
//! Ticket 23: a verified Streamer opens a market on their own coin, Kora pays the fee and
//! the rent pool the rent; a mirrored pair opens both sides or neither; one Up or down and
//! one pair per Stream; only the registry authority verifies; opening decides nothing.
mod common;
use anchor_lang::{
    solana_program::instruction::Instruction, AccountDeserialize, AccountSerialize,
    InstructionData, ToAccountMetas,
};
use anchor_spl::token::spl_token;
use common::*;
use litesvm::types::TransactionResult;
use predict_fork::vault::{CoinBook, Vault, VaultMarket};
use predict_fork::vault_math::split_fees;
use predict_fork::{Menu, OpenMarketArgs, RentPool, Streamer, SwapDirection};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const NAV: u64 = 10_000 * USDC; // 2% = $200
/// Quote reserve $2M: Up or down cap = 1.2% x 2M x 5% = $1,200 (so NAV's 2% binds).
const QUOTE: u64 = 2_000_000 * USDC;
const START: i64 = T0; // the opening Reading's pin
const SYSVAR_IX: &str = "Sysvar1nstructions1111111111111111111111111";

fn ix<D: InstructionData, A: ToAccountMetas>(data: D, accounts: A) -> Instruction {
    Instruction::new_with_bytes(pid(), &data.data(), accounts.to_account_metas(None))
}
fn vpda(seed: &[u8]) -> Pk {
    pda(&[seed])
}
fn mkt(id: u64) -> Pk {
    pda(&[b"market", &id.to_le_bytes()])
}

/// Kora pays the fee; the Streamer (and anyone else) only signs.
fn send_as(svm: &mut litesvm::LiteSVM, kora: &Keypair, signers: &[&Keypair], ixs: &[Instruction]) -> TransactionResult {
    svm.expire_blockhash();
    let mut all = vec![cu_limit()];
    all.extend_from_slice(ixs);
    let msg = Message::new_with_blockhash(&all, Some(&kora.pubkey()), &svm.latest_blockhash());
    let mut sg: Vec<&Keypair> = vec![kora];
    sg.extend_from_slice(signers);
    svm.send_transaction(VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &sg).unwrap())
}

struct S {
    f: Fx,
    authority: Keypair,
    opener: Keypair,
    kora: Keypair,
    streamer: Keypair,
    streamer_usdc: Pk,
    product: Keypair,
    product_usdc: Pk,
    mint: Pk,
}

impl S {
    fn new() -> S {
        S::build(None)
    }

    /// `fixed` = (streamer, kora, mint, collateral): the keys the console fixture was built with.
    fn build(fixed: Option<(Keypair, Keypair, Pk, Pk)>) -> S {
        let mut f = Fx::bare();
        if let Some((_, _, _, collateral)) = &fixed {
            let old = f.svm.get_account(&f.collateral).unwrap();
            f.svm.set_account(*collateral, old).unwrap();
            f.collateral = *collateral;
        }
        f.at(T0 - 100);
        let (streamer, kora, mint) = match fixed {
            Some((s, k, m, _)) => (s, k, m),
            None => (Keypair::new(), Keypair::new(), Pk::new_unique()),
        };
        let (authority, opener, product) = (Keypair::new(), Keypair::new(), Keypair::new());
        for k in [&authority, &opener, &kora] {
            f.svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        }
        let c = f.collateral;
        let mut tok = |f: &mut Fx, owner: Pk| {
            let a = Pk::new_unique();
            f.svm.set_account(a, token_account(c, owner, 0)).unwrap();
            a
        };
        let streamer_usdc = tok(&mut f, streamer.pubkey());
        let product_usdc = tok(&mut f, product.pubkey());
        let mut s = S { f, authority, opener, kora, streamer, streamer_usdc, product, product_usdc, mint };
        let i = ix(
            predict_fork::instruction::InitializeVault {
                authority: s.authority.pubkey(),
                opener: s.opener.pubkey(),
                product_recipient: s.product.pubkey(),
                tvl_cap: 100_000 * USDC,
                first_epoch_end_ts: T0 + 86_400,
            },
            predict_fork::accounts::InitializeVault {
                payer: s.f.creator.pubkey(),
                vault: vpda(b"vault_state"),
                collateral_mint: c,
                share_mint: vpda(b"share_mint"),
                usdc: vpda(b"vault_usdc"),
                queue_usdc: vpda(b"queue_usdc"),
                share_escrow: vpda(b"share_escrow"),
                system_program: anchor_lang::system_program::ID,
                token_program: spl_token::ID,
            },
        );
        let cr = s.f.creator.insecure_clone();
        send(&mut s.f.svm, &cr, &[i]).unwrap();
        // The vault holds NAV of idle USDC at the epoch's NAV (as after a roll).
        let key = vpda(b"vault_state");
        let mut acc = s.f.svm.get_account(&key).unwrap();
        let mut v = Vault::try_deserialize(&mut acc.data.as_slice()).unwrap();
        v.epoch_nav = NAV;
        let mut data = Vec::new();
        v.try_serialize(&mut data).unwrap();
        acc.data = data;
        s.f.svm.set_account(key, acc).unwrap();
        s.f.svm.set_account(vpda(b"vault_usdc"), token_account(c, key, NAV)).unwrap();
        // The product funds the rent pool.
        let i = ix(
            predict_fork::instruction::InitRentPool {},
            predict_fork::accounts::InitRentPool {
                payer: s.f.creator.pubkey(),
                rent_pool: vpda(b"rent_pool"),
                system_program: anchor_lang::system_program::ID,
            },
        );
        send(&mut s.f.svm, &cr, &[i]).unwrap();
        let mut pool = s.f.svm.get_account(&vpda(b"rent_pool")).unwrap();
        pool.lamports += 1_000_000_000;
        s.f.svm.set_account(vpda(b"rent_pool"), pool).unwrap();
        s
    }

    fn set_streamer(&mut self, signer: &Keypair, verified: bool) -> TransactionResult {
        let w = self.streamer.pubkey();
        let i = ix(
            predict_fork::instruction::SetStreamer {
                wallet: w,
                stream_id: [7u8; 32],
                mint: self.mint,
                verified,
                quote_usdc: QUOTE,
            },
            predict_fork::accounts::SetStreamer {
                authority: signer.pubkey(),
                vault: vpda(b"vault_state"),
                streamer: pda(&[b"streamer", w.as_ref()]),
                system_program: anchor_lang::system_program::ID,
            },
        );
        send(&mut self.f.svm, signer, &[i])
    }
    fn verify(&mut self) {
        let a = self.authority.insecure_clone();
        self.set_streamer(&a, true).unwrap();
    }
    fn streamer_state(&self) -> Streamer {
        let a = self.f.svm.get_account(&pda(&[b"streamer", self.streamer.pubkey().as_ref()])).unwrap();
        Streamer::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    fn pool(&self) -> (u64, RentPool) {
        let a = self.f.svm.get_account(&vpda(b"rent_pool")).unwrap();
        (a.lamports, RentPool::try_deserialize(&mut a.data.as_slice()).unwrap())
    }

    fn advance(&self, legs: u8) -> Instruction {
        let w = self.streamer.pubkey();
        ix(
            predict_fork::instruction::AdvanceRent { legs },
            predict_fork::accounts::AdvanceRent {
                streamer: w,
                streamer_pda: pda(&[b"streamer", w.as_ref()]),
                rent_pool: vpda(b"rent_pool"),
                coin_book: pda(&[b"coin", self.mint.as_ref()]),
                instructions: SYSVAR_IX.parse().unwrap(),
            },
        )
    }

    fn args(&self, id: u64, menu: Menu) -> OpenMarketArgs {
        OpenMarketArgs {
            market_id: id,
            name: "$COIN higher in 5 minutes?".to_string(),
            menu,
            reading_id: id,
            start_pinned_at: START,
            threshold_lamports: 0,
            initial_price_bps: 0,
        }
    }
    fn open_ix(&self, a: OpenMarketArgs, reading: Pk) -> Instruction {
        let w = self.streamer.pubkey();
        let m = mkt(a.market_id);
        ix(
            predict_fork::instruction::OpenMarket { args: a },
            predict_fork::accounts::OpenMarket {
                streamer: w,
                streamer_pda: pda(&[b"streamer", w.as_ref()]),
                vault: vpda(b"vault_state"),
                usdc: vpda(b"vault_usdc"),
                coin_book: pda(&[b"coin", self.mint.as_ref()]),
                vault_market: pda(&[b"vmkt", m.as_ref()]),
                market: m,
                collateral_mint: self.f.collateral,
                yes_mint: pda(&[b"yes_mint", m.as_ref()]),
                no_mint: pda(&[b"no_mint", m.as_ref()]),
                market_vault: pda(&[b"vault", m.as_ref()]),
                fee_vault: pda(&[b"fee_vault", m.as_ref()]),
                vault_yes: pda(&[b"vyes", m.as_ref()]),
                vault_no: pda(&[b"vno", m.as_ref()]),
                lp_position: pda(&[b"lp", m.as_ref(), vpda(b"vault_state").as_ref()]),
                start_reading: reading,
                instructions: SYSVAR_IX.parse().unwrap(),
                system_program: anchor_lang::system_program::ID,
                token_program: spl_token::ID,
            },
        )
    }
    /// The opening Reading, filed under market `id`'s address, for this Streamer's coin.
    fn opening(&mut self, id: u64, cap: Option<u64>) -> Pk {
        let (m, mint) = (mkt(id), self.mint);
        self.f.put_reading_for(m, mint, START, 1_000, cap, false, true)
    }
    fn send(&mut self, ixs: &[Instruction]) -> TransactionResult {
        let (k, s) = (self.kora.insecure_clone(), self.streamer.insecure_clone());
        send_as(&mut self.f.svm, &k, &[&s], ixs)
    }
    /// The Streamer opens an Up or down: advance + open in one Kora-sponsored transaction.
    fn open_updown(&mut self, id: u64, menu: Menu) -> TransactionResult {
        let r = self.opening(id, Some(1_000_000_000_000));
        let (a, o) = (self.advance(1), self.open_ix(self.args(id, menu), r));
        self.send(&[a, o])
    }
    fn pair_args(&self, low: u64, high: u64, cap: u64) -> (OpenMarketArgs, OpenMarketArgs) {
        let mut l = self.args(low, Menu::Pair20Low);
        l.threshold_lamports = cap * 8 / 10;
        l.initial_price_bps = 4_000;
        let mut h = self.args(high, Menu::Pair20High);
        h.reading_id = low;
        h.threshold_lamports = cap * 12 / 10;
        h.initial_price_bps = 6_000;
        (l, h)
    }
    fn open_pair(&mut self, low: u64, high: u64) -> TransactionResult {
        let cap = 1_000_000_000_000u64;
        let r = self.opening(low, Some(cap));
        let (l, h) = self.pair_args(low, high, cap);
        let (a, i1, i2) = (self.advance(2), self.open_ix(l, r), self.open_ix(h, r));
        self.send(&[a, i1, i2])
    }
    fn market(&self, id: u64) -> predict_fork::Market {
        let a = self.f.svm.get_account(&mkt(id)).unwrap();
        predict_fork::Market::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    fn vault(&self) -> Vault {
        let a = self.f.svm.get_account(&vpda(b"vault_state")).unwrap();
        Vault::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
}

#[test]
fn only_the_registry_authority_sets_the_verified_flag() {
    let mut s = S::new();
    for who in [s.opener.insecure_clone(), s.streamer.insecure_clone(), s.kora.insecure_clone()] {
        s.f.svm.airdrop(&who.pubkey(), 1_000_000_000).unwrap();
        expect_err(s.set_streamer(&who, true), "NotAuthority");
    }
    let a = s.authority.insecure_clone();
    s.set_streamer(&a, true).unwrap();
    assert!(s.streamer_state().verified);
    // The opener may refresh the quote reserve but cannot touch the flag.
    let i = ix(
        predict_fork::instruction::SetStreamerQuote { quote_usdc: 5 },
        predict_fork::accounts::SetStreamerQuote {
            signer: s.opener.pubkey(),
            vault: vpda(b"vault_state"),
            streamer: pda(&[b"streamer", s.streamer.pubkey().as_ref()]),
        },
    );
    let o = s.opener.insecure_clone();
    send(&mut s.f.svm, &o, &[i]).unwrap();
    assert!(s.streamer_state().verified);
    assert_eq!(s.streamer_state().quote_usdc, 5);
    // The authority can also revoke.
    s.set_streamer(&a, false).unwrap();
    assert!(!s.streamer_state().verified);
}

#[test]
fn an_unverified_streamer_opens_nothing() {
    let mut s = S::new();
    let a = s.authority.insecure_clone();
    s.set_streamer(&a, false).unwrap();
    s.f.at(START + 5);
    expect_err(s.open_updown(1, Menu::UpDown5), "NotVerified");
}

#[test]
fn a_verified_streamer_opens_on_their_own_coin_with_rent_from_the_pool_and_v0_from_the_vault() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    let (pool_before, _) = s.pool();
    assert_eq!(s.f.svm.get_account(&s.streamer.pubkey()).map(|a| a.lamports).unwrap_or(0), 0);
    s.open_updown(1, Menu::UpDown5).unwrap();
    let m = s.market(1);
    assert_eq!(m.streamer, s.streamer.pubkey());
    assert_eq!(m.product, s.product.pubkey());
    assert_eq!((m.template, m.open_ts, m.end_pinned_at), (0, START + 5, START + 330));
    assert_eq!(m.fee_recipient, vpda(b"vault_state"));
    // V0 = min(cap $1,200, 2% of NAV = $200).
    let vm = VaultMarket::try_deserialize(&mut s.f.svm.get_account(&pda(&[b"vmkt", mkt(1).as_ref()])).unwrap().data.as_slice()).unwrap();
    assert_eq!(vm.v0, 200 * USDC);
    assert_eq!(s.f.balance(&pda(&[b"vault", mkt(1).as_ref()])), 200 * USDC);
    // The product's rent pool paid, and the Streamer holds no lamports (Kora paid the fee).
    let (pool_after, rp) = s.pool();
    assert!(pool_after < pool_before && rp.advanced == pool_before - pool_after);
    assert_eq!(s.f.svm.get_account(&s.streamer.pubkey()).map(|a| a.lamports).unwrap_or(0), 0);
    let book = CoinBook::try_deserialize(&mut s.f.svm.get_account(&pda(&[b"coin", s.mint.as_ref()])).unwrap().data.as_slice()).unwrap();
    assert_eq!((book.open_markets, book.total_v0), (1, 200 * USDC));
}

#[test]
fn the_opening_reading_must_be_this_streamers_coin() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    let other = Pk::new_unique();
    let r = s.f.put_reading_for(mkt(1), other, START, 1_000, Some(1), false, true);
    let (a, o) = (s.advance(1), s.open_ix(s.args(1, Menu::UpDown5), r));
    expect_err(s.send(&[a, o]), "WrongMint");
}

#[test]
fn the_menu_fixes_the_terms_and_a_streamer_supplies_no_side_threshold_or_price() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    let r = s.opening(1, Some(1_000_000_000_000));
    // An Up or down with a threshold or a seed price is off the menu.
    let mut a = s.args(1, Menu::UpDown5);
    a.threshold_lamports = 5;
    let (adv, o) = (s.advance(1), s.open_ix(a, r));
    expect_err(s.send(&[adv, o]), "BadMenu");
    let mut a = s.args(1, Menu::UpDown5);
    a.initial_price_bps = 9_000;
    let (adv, o) = (s.advance(1), s.open_ix(a, r));
    expect_err(s.send(&[adv, o]), "BadMenu");
    // A pair threshold must sit on the opening Reading's cap.
    let (mut l, h) = s.pair_args(1, 2, 1_000_000_000_000);
    l.threshold_lamports = 900_000_000_000; // 90% of cap, not the menu's 80%
    let (adv, i1, i2) = (s.advance(2), s.open_ix(l, r), s.open_ix(h, r));
    expect_err(s.send(&[adv, i1, i2]), "BadMenu");
    // And a seed outside the 10 to 90 cent band is refused.
    let (mut l, h) = s.pair_args(1, 2, 1_000_000_000_000);
    l.initial_price_bps = 9_500;
    let (adv, i1, i2) = (s.advance(2), s.open_ix(l, r), s.open_ix(h, r));
    expect_err(s.send(&[adv, i1, i2]), "BadMenu");
}

#[test]
fn opening_can_be_delayed_a_little_but_not_chosen() {
    let mut s = S::new();
    s.verify();
    s.f.at(START - 1);
    expect_err(s.open_updown(1, Menu::UpDown5), "OpenWindow");
    s.f.at(START + 601);
    expect_err(s.open_updown(1, Menu::UpDown5), "OpenWindow");
    // Even a 5-minute market opened this late has no trading window left: it can't open.
    s.f.at(START + 600);
    expect_err(s.open_updown(1, Menu::UpDown5), "InvalidWindow");
    s.open_updown(1, Menu::UpDown15).unwrap();
    // The market's window is the menu's from the Reading's pin, however late it opened.
    assert_eq!(s.market(1).end_pinned_at, START + 930);
}

#[test]
fn a_streamer_runs_one_up_or_down_at_a_time() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    s.open_updown(1, Menu::UpDown5).unwrap();
    expect_err(s.open_updown(2, Menu::UpDown15), "StreamBusy");
    assert_eq!(s.streamer_state().updown_market, mkt(1));
    // Once the first market's end Reading has pinned, the slot is free.
    s.f.at(START + 330);
    // A new opening Reading for the next market.
    let mut st = s.f.svm.get_account(&pda(&[b"streamer", s.streamer.pubkey().as_ref()])).unwrap();
    let _ = &mut st;
    let r = s.f.put_reading_for(mkt(2), s.mint, START + 330, 1_000, Some(1), false, true);
    let mut a = s.args(2, Menu::UpDown5);
    a.start_pinned_at = START + 330;
    let (adv, o) = (s.advance(1), s.open_ix(a, r));
    s.send(&[adv, o]).unwrap();
    assert_eq!(s.streamer_state().updown_market, mkt(2));
}

#[test]
fn a_mirrored_pair_opens_both_sides() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    s.open_pair(10, 11).unwrap();
    let (lo, hi) = (s.market(10), s.market(11));
    assert_eq!((lo.template, hi.template), (1, 1));
    assert_eq!(lo.threshold_lamports, 800_000_000_000);
    assert_eq!(hi.threshold_lamports, 1_200_000_000_000);
    // Both are filed under the LOW market's address.
    assert_eq!((lo.reading_market, hi.reading_market), (mkt(10), mkt(10)));
    assert_eq!((lo.end_pinned_at, hi.end_pinned_at), (START + 3630, START + 3630));
    assert_eq!(s.vault().open_markets, 2);
    let st = s.streamer_state();
    assert_eq!((st.pair_low, st.pair_high), (mkt(10), mkt(11)));
    // A second pair is refused while this one runs, and an Up or down is unaffected.
    expect_err(s.open_pair(12, 13), "StreamBusy");
    s.open_updown(14, Menu::UpDown5).unwrap();
}

#[test]
fn a_pair_opens_both_sides_or_neither() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    let cap = 1_000_000_000_000u64;
    let r = s.opening(10, Some(cap));
    let (l, h) = s.pair_args(10, 11, cap);
    // One leg alone.
    let (adv, i1) = (s.advance(1), s.open_ix(l.clone(), r));
    expect_err(s.send(&[adv, i1]), "PairIncomplete");
    let (adv, i2) = (s.advance(1), s.open_ix(h.clone(), r));
    expect_err(s.send(&[adv, i2]), "PairIncomplete");
    // A partner that isn't this pair's other half (not mirrored, wrong parent).
    let mut wrong = h.clone();
    wrong.reading_id = 99;
    let (adv, i1, i2) = (s.advance(2), s.open_ix(l.clone(), r), s.open_ix(wrong, r));
    assert!(s.send(&[adv, i1, i2]).is_err());
    // The second leg fails (the High threshold is off the menu): the Low leg is undone too.
    let mut bad = h.clone();
    bad.threshold_lamports = 1;
    let (adv, i1, i2) = (s.advance(2), s.open_ix(l.clone(), r), s.open_ix(bad, r));
    expect_err(s.send(&[adv, i1, i2]), "BadMenu");
    assert!(s.f.svm.get_account(&mkt(10)).is_none());
    assert!(s.f.svm.get_account(&mkt(11)).is_none());
    assert_eq!(s.vault().open_markets, 0);
    assert_eq!(s.streamer_state().pair_low, Pk::default());
    // A different tool's Up or down between the legs breaks the pairing too.
    let r2 = s.opening(20, Some(cap));
    let (adv, i1, mid, i2) = (
        s.advance(2),
        s.open_ix(l.clone(), r),
        s.open_ix(s.args(20, Menu::UpDown5), r2),
        s.open_ix(h.clone(), r),
    );
    assert!(s.send(&[adv, i1, mid, i2]).is_err());
    assert!(s.f.svm.get_account(&mkt(10)).is_none());
    // And with enough liquidity gone for one side, neither opens: set Q so the +/-20%
    // legs' caps fall under the $50 floor.
    let w = s.streamer.pubkey();
    let q = ix(
        predict_fork::instruction::SetStreamerQuote { quote_usdc: 1_000 * USDC },
        predict_fork::accounts::SetStreamerQuote {
            signer: s.authority.pubkey(),
            vault: vpda(b"vault_state"),
            streamer: pda(&[b"streamer", w.as_ref()]),
        },
    );
    let a = s.authority.insecure_clone();
    send(&mut s.f.svm, &a, &[q]).unwrap();
    let (adv, i1, i2) = (s.advance(2), s.open_ix(l, r), s.open_ix(h, r));
    expect_err(s.send(&[adv, i1, i2]), "NotEnoughLiquidity");
    assert!(s.f.svm.get_account(&mkt(10)).is_none());
}

#[test]
fn a_rent_advance_must_be_spent_on_this_streamers_opening() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    let adv = s.advance(1);
    expect_err(s.send(&[adv]), "RentNotSpent");
    // Not enough opens to cover the legs it was sized for.
    let r = s.opening(1, Some(1));
    let (adv, o) = (s.advance(2), s.open_ix(s.args(1, Menu::UpDown5), r));
    expect_err(s.send(&[adv, o]), "RentNotSpent");
}

#[test]
fn the_streamers_tenth_is_paid_at_settle_and_the_vault_rent_returns_to_the_pool() {
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    s.open_updown(1, Menu::UpDown5).unwrap();
    // A trader pays fees.
    let m = mkt(1);
    s.f.market_id = 1;
    s.f.market = m;
    s.f.yes_mint = pda(&[b"yes_mint", m.as_ref()]);
    s.f.no_mint = pda(&[b"no_mint", m.as_ref()]);
    s.f.vault = pda(&[b"vault", m.as_ref()]);
    s.f.fee_vault = pda(&[b"fee_vault", m.as_ref()]);
    s.f.reading_market = m;
    let u = s.f.user(1_000 * USDC);
    s.f.swap(&u, SwapDirection::UsdcToYes, 100 * USDC, 0).unwrap();
    let fees = s.f.balance(&s.f.fee_vault);
    assert!(fees > 0);
    // Settle from the Readings: nobody reports; the Crank only samples.
    s.f.at(START + 330);
    let (st, en) = (
        s.f.put_reading_for(m, s.mint, START, 1_000, Some(1), false, true),
        s.f.put_reading_for(m, s.mint, START + 330, 2_000, Some(1), false, true),
    );
    let c = s.f.creator.insecure_clone();
    s.f.settle_with(&c, st, en).unwrap();
    // settle_position, then the 80/10/10 sweep.
    let pos = predict_fork::accounts::VaultPosition {
        caller: c.pubkey(),
        vault: vpda(b"vault_state"),
        usdc: vpda(b"vault_usdc"),
        coin_book: pda(&[b"coin", s.mint.as_ref()]),
        vault_market: pda(&[b"vmkt", m.as_ref()]),
        market: m,
        market_vault: s.f.vault,
        yes_mint: s.f.yes_mint,
        no_mint: s.f.no_mint,
        vault_yes: pda(&[b"vyes", m.as_ref()]),
        vault_no: pda(&[b"vno", m.as_ref()]),
        lp_position: pda(&[b"lp", m.as_ref(), vpda(b"vault_state").as_ref()]),
        token_program: spl_token::ID,
    };
    send(&mut s.f.svm, &c, &[ix(predict_fork::instruction::SettlePosition {}, pos)]).unwrap();
    let sweep = ix(
        predict_fork::instruction::SweepFeesSplit {},
        predict_fork::accounts::SweepFeesSplit {
            signer: c.pubkey(),
            market: m,
            fee_vault: s.f.fee_vault,
            vault_usdc: vpda(b"vault_usdc"),
            streamer_usdc: s.streamer_usdc,
            product_usdc: s.product_usdc,
            token_program: spl_token::ID,
        },
    );
    send(&mut s.f.svm, &c, &[sweep]).unwrap();
    assert_eq!(s.f.balance(&s.streamer_usdc), split_fees(fees).1);
    assert_eq!(s.f.balance(&s.product_usdc), split_fees(fees).2);

    // Close the vault-side accounts: the rent goes back to the pool.
    let (pool_before, rp_before) = s.pool();
    let close = ix(
        predict_fork::instruction::CloseMarketAccounts {},
        predict_fork::accounts::CloseMarketAccounts {
            caller: c.pubkey(),
            vault: vpda(b"vault_state"),
            rent_pool: vpda(b"rent_pool"),
            market: m,
            vault_market: pda(&[b"vmkt", m.as_ref()]),
            vault_yes: pda(&[b"vyes", m.as_ref()]),
            vault_no: pda(&[b"vno", m.as_ref()]),
            lp_position: pda(&[b"lp", m.as_ref(), vpda(b"vault_state").as_ref()]),
            token_program: spl_token::ID,
        },
    );
    send(&mut s.f.svm, &c, &[close]).unwrap();
    let (pool_after, rp) = s.pool();
    assert!(pool_after > pool_before);
    assert_eq!(rp.refunded - rp_before.refunded, pool_after - pool_before);
    assert!(s.f.svm.get_account(&pda(&[b"vmkt", m.as_ref()])).is_none());
}

#[test]
fn there_is_no_instruction_for_anyone_to_decide_an_outcome_or_open_for_a_streamer() {
    // The Crank's opener key is not a signer of open_market: only the Streamer's wallet is,
    // and the terms derive from the menu and the Readings.
    let mut s = S::new();
    s.verify();
    s.f.at(START + 5);
    let r = s.opening(1, Some(1));
    let mut o = s.open_ix(s.args(1, Menu::UpDown5), r);
    o.accounts[0].pubkey = s.opener.pubkey(); // the opener tries to sign in the Streamer's place
    let k = s.kora.insecure_clone();
    let op = s.opener.insecure_clone();
    assert!(send_as(&mut s.f.svm, &k, &[&op], &[o]).is_err());
}

// ---- the transactions the console builds (packages/predict-client/test/fixtures/fork-open.json) ----

fn fixture() -> serde_json::Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../predict-client/test/fixtures/fork-open.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn pk(v: &serde_json::Value) -> Pk {
    v.as_str().unwrap().parse().unwrap()
}

fn tx_from(wire: &str) -> VersionedTransaction {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(wire).unwrap();
    bincode::deserialize(&bytes).unwrap()
}

/// Rust-side world matching the fixture: its keys, mint, collateral and a verified Streamer.
fn console_world(fx: &serde_json::Value) -> S {
    let keys = (
        Keypair::new_from_array([fx["streamerSeed"].as_u64().unwrap() as u8; 32]),
        Keypair::new_from_array([fx["koraSeed"].as_u64().unwrap() as u8; 32]),
        pk(&fx["mint"]),
        pk(&fx["collateralMint"]),
    );
    let mut s = S::build(Some(keys));
    s.f.svm = std::mem::take(&mut s.f.svm).with_blockhash_check(false);
    s.verify();
    s.f.at(START + 5);
    s
}

fn run_wire(s: &mut S, wire: &str) -> TransactionResult {
    s.f.svm.expire_blockhash();
    s.f.svm.send_transaction(tx_from(wire))
}

#[test]
fn the_console_built_up_or_down_transaction_opens_a_market() {
    let fx = fixture();
    let mut s = console_world(&fx);
    let u = &fx["updown"];
    let (m, mint) = (mkt(u["marketId"].as_u64().unwrap()), s.mint);
    let r = s.f.put_reading_for(m, mint, START, 1_000, Some(1), false, true);
    assert_eq!(r, pk(&u["reading"]), "the console derives the same Reading address");
    run_wire(&mut s, u["wire"].as_str().unwrap()).unwrap();
    let mk = s.market(u["marketId"].as_u64().unwrap());
    assert_eq!(mk.streamer, s.streamer.pubkey());
    assert_eq!(mk.end_pinned_at, START + 330);
}

#[test]
fn the_console_built_pair_transaction_with_its_lookup_table_opens_both_sides() {
    use anchor_lang::solana_program::pubkey::Pubkey;
    let fx = fixture();
    let mut s = console_world(&fx);
    let p = &fx["pair"];
    // The lookup table account the deployment creates: header, then the addresses.
    let lut = &p["lookupTable"];
    let mut data = vec![0u8; 56];
    data[0..4].copy_from_slice(&1u32.to_le_bytes());
    data[4..12].copy_from_slice(&u64::MAX.to_le_bytes());
    for a in lut["addresses"].as_array().unwrap() {
        data.extend_from_slice(pk(a).as_ref());
    }
    s.f.svm
        .set_account(
            pk(&lut["address"]),
            solana_account::Account {
                lamports: 10_000_000,
                data,
                owner: "AddressLookupTab1e1111111111111111111111111".parse::<Pubkey>().unwrap(),
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
    let (low, high, mint) = (p["low"].as_u64().unwrap(), p["high"].as_u64().unwrap(), s.mint);
    let r = s.f.put_reading_for(mkt(low), mint, START, 1_000, Some(fx["cap"].as_str().unwrap().parse().unwrap()), false, true);
    assert_eq!(r, pk(&p["reading"]));
    run_wire(&mut s, p["wire"].as_str().unwrap()).unwrap();
    assert_eq!(s.market(low).threshold_lamports, 800_000_000_000);
    assert_eq!(s.market(high).threshold_lamports, 1_200_000_000_000);
    assert_eq!(s.vault().open_markets, 2);
}
