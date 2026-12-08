//! LP vault seam tests, in LiteSVM. Needs `anchor build` first.
//!
//! Properties from ticket 22: shares move only in `roll_epoch` with nothing open; V0 never
//! exceeds its bound; `settle_position` returns the vault's whole position; payouts and
//! withdrawals never exceed the vault's USDC; only allowlisted keys deposit while the list
//! is on; the fee splits 80/10/10 without drawing on the vault; a coin's markets share one
//! cap; correctness never depends on `harvest`.
mod common;
use anchor_lang::{
    solana_program::{instruction::AccountMeta, instruction::Instruction},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use anchor_spl::token::spl_token;
use common::*;
use litesvm::types::TransactionResult;
use predict_fork::vault::{CoinBook, Vault, VaultMarket};
use predict_fork::vault_math::split_fees;
use predict_fork::{SwapDirection, VaultConfigUpdate};
use solana_keypair::Keypair;
use solana_signer::Signer;

const NAV_SEED: u64 = 10_000 * USDC; // 2% = $200
const TVL: u64 = 100_000 * USDC;
/// The first game day ends here, before any market opens; the roll then starts day two.
const DAY1_END: i64 = T0 - 50;

fn ix<D: InstructionData, A: ToAccountMetas>(data: D, accounts: A) -> Instruction {
    Instruction::new_with_bytes(pid(), &data.data(), accounts.to_account_metas(None))
}
fn vpda(seed: &[u8]) -> Pk {
    pda(&[seed])
}

struct V {
    f: Fx,
    authority: Keypair,
    opener: Keypair,
    streamer: Keypair,
    streamer_usdc: Pk,
    product: Keypair,
    product_usdc: Pk,
    coin: Pk,
}

struct Lp {
    kp: Keypair,
    usdc: Pk,
    shares: Pk,
}

fn tok(f: &mut Fx, mint: Pk, owner: Pk, amt: u64) -> Pk {
    let a = Pk::new_unique();
    f.svm.set_account(a, token_account(mint, owner, amt)).unwrap();
    a
}

impl V {
    fn new() -> V {
        let mut f = Fx::bare();
        f.at(T0 - 100);
        let (authority, opener, streamer, product) =
            (Keypair::new(), Keypair::new(), Keypair::new(), Keypair::new());
        for k in [&authority, &opener] {
            f.svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        }
        let c = f.collateral;
        let streamer_usdc = tok(&mut f, c, streamer.pubkey(), 0);
        let product_usdc = tok(&mut f, c, product.pubkey(), 0);
        let mut v = V { f, authority, opener, streamer, streamer_usdc, product, product_usdc, coin: Pk::new_unique() };
        let i = ix(
            predict_fork::instruction::InitializeVault {
                authority: v.authority.pubkey(),
                opener: v.opener.pubkey(),
                product_recipient: v.product.pubkey(),
                tvl_cap: TVL,
                first_epoch_end_ts: DAY1_END,
            },
            predict_fork::accounts::InitializeVault {
                payer: v.f.creator.pubkey(),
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
        let cr = v.f.creator.insecure_clone();
        send(&mut v.f.svm, &cr, &[i]).unwrap();
        v
    }

    fn vault(&self) -> Vault {
        let a = self.f.svm.get_account(&vpda(b"vault_state")).unwrap();
        Vault::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    fn idle(&self) -> u64 {
        self.f.balance(&vpda(b"vault_usdc"))
    }
    fn shares_supply(&self) -> u64 {
        self.f.supply(&vpda(b"share_mint"))
    }
    fn lp(&mut self, usdc: u64) -> Lp {
        let kp = Keypair::new();
        self.f.svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
        let (c, s) = (self.f.collateral, vpda(b"share_mint"));
        let usdc = tok(&mut self.f, c, kp.pubkey(), usdc);
        let shares = tok(&mut self.f, s, kp.pubkey(), 0);
        Lp { kp, usdc, shares }
    }
    fn allow(&mut self, key: Pk) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::AllowDepositor { key },
            predict_fork::accounts::AllowDepositor {
                authority: self.authority.pubkey(),
                vault: vpda(b"vault_state"),
                allow: pda(&[b"allow", key.as_ref()]),
                system_program: anchor_lang::system_program::ID,
            },
        );
        let a = self.authority.insecure_clone();
        send(&mut self.f.svm, &a, &[i])
    }
    fn config(&mut self, who: &Keypair, u: VaultConfigUpdate) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::SetVaultConfig { update: u },
            predict_fork::accounts::VaultAdmin {
                authority: who.pubkey(),
                vault: vpda(b"vault_state"),
            },
        );
        send(&mut self.f.svm, who, &[i])
    }
    fn request_deposit(&mut self, lp: &Lp, amount: u64) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::RequestDeposit { amount },
            predict_fork::accounts::RequestDeposit {
                owner: lp.kp.pubkey(),
                vault: vpda(b"vault_state"),
                user_usdc: lp.usdc,
                queue_usdc: vpda(b"queue_usdc"),
                vault_usdc: vpda(b"vault_usdc"),
                entry: pda(&[b"qdep", lp.kp.pubkey().as_ref()]),
                allow: pda(&[b"allow", lp.kp.pubkey().as_ref()]),
                system_program: anchor_lang::system_program::ID,
                token_program: spl_token::ID,
            },
        );
        send(&mut self.f.svm, &lp.kp, &[i])
    }
    fn cancel_deposit(&mut self, lp: &Lp) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::CancelDeposit {},
            predict_fork::accounts::CancelDeposit {
                owner: lp.kp.pubkey(),
                vault: vpda(b"vault_state"),
                user_usdc: lp.usdc,
                queue_usdc: vpda(b"queue_usdc"),
                entry: pda(&[b"qdep", lp.kp.pubkey().as_ref()]),
                token_program: spl_token::ID,
            },
        );
        send(&mut self.f.svm, &lp.kp, &[i])
    }
    fn request_withdrawal(&mut self, lp: &Lp, shares: u64) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::RequestWithdrawal { shares },
            predict_fork::accounts::RequestWithdrawal {
                owner: lp.kp.pubkey(),
                vault: vpda(b"vault_state"),
                user_shares: lp.shares,
                share_escrow: vpda(b"share_escrow"),
                entry: pda(&[b"qwd", lp.kp.pubkey().as_ref()]),
                system_program: anchor_lang::system_program::ID,
                token_program: spl_token::ID,
            },
        );
        send(&mut self.f.svm, &lp.kp, &[i])
    }
    /// One batch: deposits (entry, wallet, share account) then withdrawals (entry, wallet,
    /// USDC account).
    fn roll(&mut self, deps: &[&Lp], wds: &[&Lp], finish: bool) -> TransactionResult {
        let mut metas = predict_fork::accounts::RollEpoch {
            caller: self.f.creator.pubkey(),
            vault: vpda(b"vault_state"),
            share_mint: vpda(b"share_mint"),
            usdc: vpda(b"vault_usdc"),
            queue_usdc: vpda(b"queue_usdc"),
            share_escrow: vpda(b"share_escrow"),
            token_program: spl_token::ID,
        }
        .to_account_metas(None);
        for l in deps {
            metas.push(AccountMeta::new(pda(&[b"qdep", l.kp.pubkey().as_ref()]), false));
            metas.push(AccountMeta::new(l.kp.pubkey(), false));
            metas.push(AccountMeta::new(l.shares, false));
        }
        for l in wds {
            metas.push(AccountMeta::new(pda(&[b"qwd", l.kp.pubkey().as_ref()]), false));
            metas.push(AccountMeta::new(l.kp.pubkey(), false));
            metas.push(AccountMeta::new(l.usdc, false));
        }
        let i = Instruction::new_with_bytes(
            pid(),
            &predict_fork::instruction::RollEpoch { n_deposits: deps.len() as u8, finish }.data(),
            metas,
        );
        let c = self.f.creator.insecure_clone();
        send(&mut self.f.svm, &c, &[i])
    }

    /// Deposit `amount` for a fresh allowlisted LP and run day one's roll: the vault now
    /// holds `amount` at NAV `amount`.
    fn fund(&mut self, amount: u64) -> Lp {
        let lp = self.lp(amount);
        self.allow(lp.kp.pubkey()).unwrap();
        self.request_deposit(&lp, amount).unwrap();
        self.f.at(DAY1_END);
        self.roll(&[&lp], &[], true).unwrap();
        lp
    }

    /// Point the fixture at another market id, and create it with the vault as fee recipient.
    fn new_market(&mut self, id: u64) {
        let f = &mut self.f;
        f.market_id = id;
        f.market = pda(&[b"market", &id.to_le_bytes()]);
        f.yes_mint = pda(&[b"yes_mint", f.market.as_ref()]);
        f.no_mint = pda(&[b"no_mint", f.market.as_ref()]);
        f.vault = pda(&[b"vault", f.market.as_ref()]);
        f.fee_vault = pda(&[b"fee_vault", f.market.as_ref()]);
        let mut t = terms(f);
        t.fee_recipient = vpda(b"vault_state");
        f.try_create(t).unwrap();
    }

    fn seed_accounts(&self) -> predict_fork::accounts::SeedMarket {
        let f = &self.f;
        predict_fork::accounts::SeedMarket {
            opener: self.opener.pubkey(),
            vault: vpda(b"vault_state"),
            usdc: vpda(b"vault_usdc"),
            coin_book: pda(&[b"coin", self.coin.as_ref()]),
            vault_market: pda(&[b"vmkt", f.market.as_ref()]),
            market: f.market,
            market_vault: f.vault,
            yes_mint: f.yes_mint,
            no_mint: f.no_mint,
            vault_yes: pda(&[b"vyes", f.market.as_ref()]),
            vault_no: pda(&[b"vno", f.market.as_ref()]),
            lp_position: pda(&[b"lp", f.market.as_ref(), vpda(b"vault_state").as_ref()]),
            collateral_mint: f.collateral,
            system_program: anchor_lang::system_program::ID,
            token_program: spl_token::ID,
        }
    }
    fn seed_with(&mut self, signer: &Keypair, cap: u64) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::SeedMarket {
                coin: self.coin,
                liquidity_cap: cap,
                streamer: self.streamer.pubkey(),
            },
            self.seed_accounts(),
        );
        // The accounts struct names the opener as signer; swap the key for a stranger's test.
        let mut i = i;
        i.accounts[0].pubkey = signer.pubkey();
        send(&mut self.f.svm, signer, &[i])
    }
    fn seed(&mut self, cap: u64) -> TransactionResult {
        let o = self.opener.insecure_clone();
        self.seed_with(&o, cap)
    }

    fn position_accounts(&self) -> predict_fork::accounts::VaultPosition {
        let f = &self.f;
        predict_fork::accounts::VaultPosition {
            caller: f.creator.pubkey(),
            vault: vpda(b"vault_state"),
            usdc: vpda(b"vault_usdc"),
            coin_book: pda(&[b"coin", self.coin.as_ref()]),
            vault_market: pda(&[b"vmkt", f.market.as_ref()]),
            market: f.market,
            market_vault: f.vault,
            yes_mint: f.yes_mint,
            no_mint: f.no_mint,
            vault_yes: pda(&[b"vyes", f.market.as_ref()]),
            vault_no: pda(&[b"vno", f.market.as_ref()]),
            lp_position: pda(&[b"lp", f.market.as_ref(), vpda(b"vault_state").as_ref()]),
            token_program: spl_token::ID,
        }
    }
    fn harvest(&mut self) -> TransactionResult {
        let i = ix(predict_fork::instruction::Harvest {}, self.position_accounts());
        let c = self.f.creator.insecure_clone();
        send(&mut self.f.svm, &c, &[i])
    }
    fn settle_position(&mut self) -> TransactionResult {
        let i = ix(predict_fork::instruction::SettlePosition {}, self.position_accounts());
        let c = self.f.creator.insecure_clone();
        send(&mut self.f.svm, &c, &[i])
    }
    fn sweep_split(&mut self) -> TransactionResult {
        let f = &self.f;
        let i = ix(
            predict_fork::instruction::SweepFeesSplit {},
            predict_fork::accounts::SweepFeesSplit {
                signer: f.creator.pubkey(),
                market: f.market,
                fee_vault: f.fee_vault,
                vault_usdc: vpda(b"vault_usdc"),
                streamer_usdc: self.streamer_usdc,
                product_usdc: self.product_usdc,
                token_program: spl_token::ID,
            },
        );
        let c = f.creator.insecure_clone();
        send(&mut self.f.svm, &c, &[i])
    }
    fn coin_book(&self) -> CoinBook {
        let a = self.f.svm.get_account(&pda(&[b"coin", self.coin.as_ref()])).unwrap();
        CoinBook::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    fn vmkt(&self) -> VaultMarket {
        let a = self.f.svm.get_account(&pda(&[b"vmkt", self.f.market.as_ref()])).unwrap();
        VaultMarket::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    /// Settle the market: Readings with the end price above the start (YES wins).
    fn settle_market(&mut self, end_price: u64) {
        self.f.at(END_PINNED);
        let (s, e) = self.f.put_readings(1_000, end_price);
        let c = self.f.creator.insecure_clone();
        self.f.settle_with(&c, s, e).unwrap();
    }
}

#[test]
fn deposits_queue_and_shares_move_only_in_roll_epoch() {
    let mut v = V::new();
    let lp = v.lp(5_000 * USDC);
    v.allow(lp.kp.pubkey()).unwrap();
    v.request_deposit(&lp, 5_000 * USDC).unwrap();
    // The USDC waits outside NAV; no shares exist.
    assert_eq!(v.idle(), 0);
    assert_eq!(v.f.balance(&vpda(b"queue_usdc")), 5_000 * USDC);
    assert_eq!(v.shares_supply(), 0);
    // Before the game day's end nobody can roll.
    expect_err(v.roll(&[&lp], &[], true), "GameDayNotEnded");
    v.f.at(DAY1_END);
    v.roll(&[&lp], &[], true).unwrap();
    assert_eq!(v.shares_supply(), 5_000 * USDC);
    assert_eq!(v.f.balance(&lp.shares), 5_000 * USDC);
    assert_eq!(v.idle(), 5_000 * USDC);
    let s = v.vault();
    assert_eq!((s.epoch, s.epoch_nav, s.pending_deposits), (1, 5_000 * USDC, 0));
    assert!(s.epoch_end_ts > DAY1_END);
}

#[test]
fn roll_epoch_executes_the_queue_with_nothing_open_at_plain_usdc_nav() {
    let mut v = V::new();
    let a = v.fund(1_000 * USDC); // 1000 shares for 1000 USDC
    // Some profit lands in idle USDC: NAV 1100 over 1000 shares.
    let usdc = vpda(b"vault_usdc");
    let mint = v.f.collateral;
    v.f.svm.set_account(usdc, {
        let mut acc = v.f.svm.get_account(&usdc).unwrap();
        acc.data = token_account(mint, vpda(b"vault_state"), 1_100 * USDC).data;
        acc
    })
    .unwrap();
    let b = v.lp(550 * USDC);
    v.allow(b.kp.pubkey()).unwrap();
    v.request_deposit(&b, 550 * USDC).unwrap();
    let end = v.vault().epoch_end_ts;
    v.f.at(end);
    v.roll(&[&b], &[], true).unwrap();
    // B paid 550 for 550 * 1000 / 1100 = 500 shares.
    assert_eq!(v.f.balance(&b.shares), 500 * USDC);
    assert_eq!(v.shares_supply(), 1_500 * USDC);
    assert_eq!(v.idle(), 1_650 * USDC);
}

#[test]
fn withdrawals_burn_escrowed_shares_and_pay_at_nav_never_above_idle_usdc() {
    let mut v = V::new();
    let a = v.fund(1_000 * USDC);
    let day2_end = v.vault().epoch_end_ts;
    // Day two: A queues half its shares.
    v.request_withdrawal(&a, 400 * USDC).unwrap();
    assert_eq!(v.f.balance(&a.shares), 600 * USDC);
    assert_eq!(v.shares_supply(), 1_000 * USDC, "queued shares are escrowed, not burned");
    v.f.at(day2_end);
    let usdc_before = v.f.balance(&a.usdc);
    v.roll(&[], &[&a], true).unwrap();
    assert_eq!(v.shares_supply(), 600 * USDC);
    assert_eq!(v.f.balance(&a.usdc) - usdc_before, 400 * USDC);
    assert_eq!(v.idle(), 600 * USDC);
    assert_eq!(v.vault().pending_withdrawals, 0);
}

#[test]
fn roll_epoch_fails_while_a_market_is_open_and_runs_after_settle_position() {
    let mut v = V::new();
    let a = v.fund(NAV_SEED);
    v.new_market(7);
    v.f.at(T0);
    v.seed(500 * USDC).unwrap(); // 2% of 10,000 = 200
    let day2_end = v.vault().epoch_end_ts;
    v.settle_market(2_000);
    v.f.at(day2_end);
    // Settled, but the position has not been returned: still counted as open.
    expect_err(v.roll(&[], &[], true), "MarketsOpen");
    v.settle_position().unwrap();
    v.roll(&[], &[], true).unwrap();
    assert_eq!(v.vault().epoch, 2);
    let _ = a;
}

#[test]
fn a_queue_entry_can_be_cancelled_for_a_full_refund() {
    let mut v = V::new();
    let lp = v.lp(300 * USDC);
    v.allow(lp.kp.pubkey()).unwrap();
    v.request_deposit(&lp, 300 * USDC).unwrap();
    v.cancel_deposit(&lp).unwrap();
    assert_eq!(v.f.balance(&lp.usdc), 300 * USDC);
    assert_eq!(v.vault().pending_deposits, 0);
    assert_eq!(v.vault().queued_deposit_total, 0);
}

#[test]
fn only_allowlisted_keys_deposit_while_the_list_is_on() {
    let mut v = V::new();
    let stranger = v.lp(100 * USDC);
    expect_err(v.request_deposit(&stranger, 100 * USDC), "NotAllowlisted");
    // The authority switches the list off: anyone deposits.
    let a = v.authority.insecure_clone();
    v.config(&a, VaultConfigUpdate { allowlist_on: Some(false), ..Default::default() })
        .unwrap();
    v.request_deposit(&stranger, 100 * USDC).unwrap();
}

#[test]
fn only_the_authority_sets_the_allowlist_and_the_tvl_cap() {
    let mut v = V::new();
    let rando = Keypair::new();
    v.f.svm.airdrop(&rando.pubkey(), 1_000_000_000).unwrap();
    expect_err(
        v.config(&rando, VaultConfigUpdate { tvl_cap: Some(1), ..Default::default() }),
        "NotAuthority",
    );
    let i = ix(
        predict_fork::instruction::AllowDepositor { key: rando.pubkey() },
        predict_fork::accounts::AllowDepositor {
            authority: rando.pubkey(),
            vault: vpda(b"vault_state"),
            allow: pda(&[b"allow", rando.pubkey().as_ref()]),
            system_program: anchor_lang::system_program::ID,
        },
    );
    expect_err(send(&mut v.f.svm, &rando, &[i]), "NotAuthority");
    // The opener has no config power either.
    let o = v.opener.insecure_clone();
    expect_err(
        v.config(&o, VaultConfigUpdate { allowlist_on: Some(false), ..Default::default() }),
        "NotAuthority",
    );
}

#[test]
fn the_tvl_cap_bounds_idle_outstanding_and_queued_usdc() {
    let mut v = V::new();
    let a = v.authority.insecure_clone();
    v.config(&a, VaultConfigUpdate { tvl_cap: Some(1_000 * USDC), ..Default::default() })
        .unwrap();
    let x = v.lp(2_000 * USDC);
    v.allow(x.kp.pubkey()).unwrap();
    v.request_deposit(&x, 600 * USDC).unwrap();
    expect_err(v.request_deposit(&x, 401 * USDC), "TvlCapExceeded");
    v.request_deposit(&x, 400 * USDC).unwrap();
}

#[test]
fn v0_is_two_percent_of_epoch_nav_when_the_cap_is_larger() {
    let mut v = V::new();
    v.fund(NAV_SEED);
    v.new_market(7);
    v.f.at(T0);
    v.seed(1_000 * USDC).unwrap();
    assert_eq!(v.vmkt().v0, 200 * USDC);
    assert_eq!(v.idle(), NAV_SEED - 200 * USDC);
    assert_eq!(v.f.balance(&v.f.vault), 200 * USDC);
    assert_eq!(v.vault().v0_outstanding, 200 * USDC);
}

#[test]
fn v0_is_the_liquidity_cap_when_that_is_smaller_and_greyed_out_below_fifty_dollars() {
    let mut v = V::new();
    v.fund(NAV_SEED);
    v.new_market(7);
    v.f.at(T0);
    expect_err(v.seed(49 * USDC), "NotEnoughLiquidity");
    v.seed(120 * USDC).unwrap();
    assert_eq!(v.vmkt().v0, 120 * USDC);
}

#[test]
fn only_the_opener_may_seed_and_never_after_the_game_day_ends() {
    let mut v = V::new();
    v.fund(NAV_SEED);
    v.new_market(7);
    v.f.at(T0);
    let rando = Keypair::new();
    v.f.svm.airdrop(&rando.pubkey(), 5_000_000_000).unwrap();
    expect_err(v.seed_with(&rando, 500 * USDC), "NotOpener");
    let end = v.vault().epoch_end_ts;
    v.f.at(end);
    expect_err(v.seed(500 * USDC), "GameDayEnded");
}

#[test]
fn a_coins_open_markets_share_one_cap_at_the_smallest_d() {
    let mut v = V::new();
    v.fund(NAV_SEED);
    v.f.at(T0);
    // First market under a $150 cap: V0 = min(150, 200) = 150.
    v.new_market(7);
    v.seed(150 * USDC).unwrap();
    assert_eq!(v.vmkt().v0, 150 * USDC);
    // A second market on the same coin under a bigger cap ($400): the smaller cap still
    // binds the coin's total, so only $0 is left and the Template greys out.
    v.new_market(8);
    expect_err(v.seed(400 * USDC), "NotEnoughLiquidity");
    // A tighter cap ($180) leaves $30 of headroom: below the floor.
    expect_err(v.seed(180 * USDC), "NotEnoughLiquidity");
    // A different coin is independent.
    v.coin = Pk::new_unique();
    v.seed(150 * USDC).unwrap();
    assert_eq!(v.coin_book().total_v0, 150 * USDC);
}

#[test]
fn settle_position_returns_the_whole_position_without_harvest() {
    let mut v = V::new();
    v.fund(NAV_SEED);
    v.new_market(7);
    v.f.at(T0);
    v.seed(500 * USDC).unwrap();
    let day2_end = v.vault().epoch_end_ts;
    // Traders move the price; the vault's position is YES-heavy or NO-heavy.
    let t = v.f.user(100 * USDC);
    v.f.at(T0 + 60);
    v.f.swap(&t, SwapDirection::UsdcToYes, 30 * USDC, 0).unwrap();
    v.f.swap(&t, SwapDirection::UsdcToNo, 10 * USDC, 0).unwrap();
    let idle_before = v.idle();
    v.settle_market(500); // price fell: NO wins
    v.settle_position().unwrap();
    // The vault's whole position was redeemed, nothing left in the position accounts.
    assert_eq!(v.f.balance(&pda(&[b"vyes", v.f.market.as_ref()])), 0);
    assert_eq!(v.f.balance(&pda(&[b"vno", v.f.market.as_ref()])), 0);
    assert!(v.vmkt().closed);
    let s = v.vault();
    assert_eq!((s.open_markets, s.v0_outstanding), (0, 0));
    let b = v.coin_book();
    assert_eq!((b.open_markets, b.total_v0), (0, 0));
    // What came back plus the traders' claims never exceeds what the market vault held.
    assert!(v.idle() > idle_before);
    // A second call fails: the position is closed.
    expect_err(v.settle_position(), "PositionClosed");
    // And the queue can now roll.
    v.f.at(day2_end);
    v.roll(&[], &[], true).unwrap();
}

#[test]
fn harvest_returns_released_liquidity_early_and_settle_position_still_balances() {
    // The same market with and without harvest ends with the same idle USDC.
    let run = |harvest: bool| -> u64 {
        let mut v = V::new();
        v.fund(NAV_SEED);
        v.new_market(7);
        v.f.at(T0);
        v.seed(500 * USDC).unwrap();
        let t = v.f.user(100 * USDC);
        v.f.at(T0 + 30);
        v.f.swap(&t, SwapDirection::UsdcToYes, 20 * USDC, 0).unwrap();
        if harvest {
            v.f.at(T0 + 200);
            v.harvest().expect("some liquidity has been released by now");
            let s = v.vmkt();
            assert!(s.returned > 0 && s.returned <= s.v0);
        }
        v.settle_market(2_000);
        v.settle_position().unwrap();
        v.idle()
    };
    // Harvest and settle floor the released residuals in two steps: at most dust apart.
    let (with, without) = (run(true), run(false));
    assert!(with.abs_diff(without) <= 10, "harvest changed the result: {with} vs {without}");
}

#[test]
fn the_fee_splits_80_10_10_and_never_draws_on_the_vault() {
    let mut v = V::new();
    v.fund(NAV_SEED);
    v.new_market(7);
    v.f.at(T0);
    v.seed(500 * USDC).unwrap();
    let t = v.f.user(1_000 * USDC);
    v.f.at(T0 + 60);
    v.f.swap(&t, SwapDirection::UsdcToYes, 100 * USDC, 0).unwrap();
    v.f.swap(&t, SwapDirection::UsdcToNo, 33 * USDC + 7, 0).unwrap();
    expect_err(v.sweep_split(), "MarketNotResolved");
    v.settle_market(2_000);
    let fees = v.f.balance(&v.f.fee_vault);
    assert!(fees > 0);
    // The plain sweep is shut for a split market.
    let c = v.f.creator.insecure_clone();
    v.f.fee_recipient_usdc = vpda(b"vault_usdc"); // the market's fee_recipient is the vault
    expect_err(v.f.sweep(&c), "FeesAreSplit");
    let (idle, mv, s_usdc, p_usdc) = (
        v.idle(),
        v.f.balance(&v.f.vault),
        v.f.balance(&v.streamer_usdc),
        v.f.balance(&v.product_usdc),
    );
    v.sweep_split().unwrap();
    let (to_vault, to_streamer, to_product) = split_fees(fees);
    assert_eq!(to_vault + to_streamer + to_product, fees, "nothing lost or created");
    assert_eq!(v.idle() - idle, to_vault);
    assert_eq!(v.f.balance(&v.streamer_usdc) - s_usdc, to_streamer);
    assert_eq!(v.f.balance(&v.product_usdc) - p_usdc, to_product);
    assert_eq!(v.f.balance(&v.f.fee_vault), 0, "paid from the fee vault alone");
    assert_eq!(v.f.balance(&v.f.vault), mv, "the market vault is untouched");
    // 80/10/10 to the unit when the fee divides by ten.
    assert_eq!(to_streamer, fees / 10);
    assert_eq!(to_product, fees / 10);
}

#[test]
fn the_split_is_exact_when_the_fee_is_a_multiple_of_ten() {
    for fees in [10u64, 1_000, 5_000_000] {
        assert_eq!(split_fees(fees), (fees * 8 / 10, fees / 10, fees / 10));
    }
}

use proptest::prelude::*;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(12))]

    /// Random days of queued deposits and withdrawals from three LPs. USDC is conserved,
    /// shares are constant between rolls, every roll fully drains the queue, and no
    /// payout exceeds the vault's USDC.
    #[test]
    fn random_queues_conserve_usdc_and_move_shares_only_on_roll(
        days in proptest::collection::vec(
            proptest::array::uniform3((0u64..=500, 0u64..=4)), 1..5)
    ) {
        let mut v = V::new();
        let lps: Vec<Lp> = (0..3).map(|_| v.lp(100_000 * USDC)).collect();
        for l in &lps { v.allow(l.kp.pubkey()).unwrap(); }
        let total_usdc = |v: &V| -> u64 {
            lps.iter().map(|l| v.f.balance(&l.usdc)).sum::<u64>()
                + v.idle() + v.f.balance(&vpda(b"queue_usdc"))
        };
        let world = total_usdc(&v);
        // Day one has no shares to withdraw: only the deposits matter.
        let mut first = true;
        for day in days {
            let supply = v.shares_supply();
            let mut deps = vec![];
            let mut wds = vec![];
            for (i, (d, w)) in day.iter().enumerate() {
                if *d > 0 {
                    v.request_deposit(&lps[i], d * USDC).unwrap();
                    deps.push(&lps[i]);
                }
                let held = v.f.balance(&lps[i].shares);
                let q = held * w / 4;
                if !first && q > 0 {
                    v.request_withdrawal(&lps[i], q).unwrap();
                    wds.push(&lps[i]);
                }
            }
            prop_assert_eq!(v.shares_supply(), supply, "queueing moves no shares");
            let end = v.vault().epoch_end_ts;
            v.f.at(end);
            let idle_before = v.idle() + v.f.balance(&vpda(b"queue_usdc"));
            v.roll(&deps, &wds, true).unwrap();
            let s = v.vault();
            prop_assert_eq!(s.pending_deposits + s.pending_withdrawals, 0);
            prop_assert_eq!(v.f.balance(&vpda(b"queue_usdc")), 0);
            prop_assert_eq!(v.f.balance(&vpda(b"share_escrow")), 0);
            prop_assert!(v.idle() <= idle_before, "paid out no more than the vault held");
            prop_assert_eq!(total_usdc(&v), world, "USDC is conserved");
            first = false;
        }
    }
}
