//! LiteSVM harness for the Predict fork. Drives the program as its callers do: the market
//! creator, traders, LPs, and anyone calling settle or split. Readings are written as the
//! Readings program's own `Reading` accounts (its crate's layout and PDA derivation); the
//! program under test must treat them as it would the real ones.
#![allow(dead_code)]
use {
    anchor_lang::{
        solana_program::{instruction::Instruction, program_pack::Pack},
        AccountDeserialize, AccountSerialize, InstructionData, ToAccountMetas,
    },
    anchor_spl::token::spl_token::{
        self,
        state::{Account as TokenAcc, AccountState, Mint},
    },
    litesvm::{types::TransactionResult, LiteSVM},
    predict_fork::{MarketTerms, Template},
    readings::state::Reading,
    solana_account::Account,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

pub type Pk = anchor_lang::prelude::Pubkey;
pub use predict_fork::SwapDirection;

pub const T0: i64 = 1_800_000_000;
pub const USDC: u64 = 1_000_000;
/// A 5-minute window: the start Reading is pinned at T0, the end at T0 + 330, so the
/// Cutoff is T0 + 300.
pub const END_PINNED: i64 = T0 + 330;
pub const CUTOFF: i64 = T0 + 300;

pub fn pid() -> Pk {
    predict_fork::id()
}
pub fn pda(seeds: &[&[u8]]) -> Pk {
    Pk::find_program_address(seeds, &pid()).0
}

pub fn set_clock(svm: &mut LiteSVM, ts: i64) {
    svm.set_sysvar(&Clock {
        slot: ts as u64,
        unix_timestamp: ts,
        ..Default::default()
    });
}

/// `SetComputeUnitLimit(1_400_000)`. Predict's own clients ask for the same: the seed
/// deposit's Newton solver costs more than the 200k default.
pub fn cu_limit() -> Instruction {
    let mut data = vec![2u8];
    data.extend_from_slice(&1_400_000u32.to_le_bytes());
    Instruction::new_with_bytes(
        "ComputeBudget111111111111111111111111111111"
            .parse()
            .unwrap(),
        &data,
        vec![],
    )
}

pub fn send(svm: &mut LiteSVM, payer: &Keypair, ixs: &[Instruction]) -> TransactionResult {
    svm.expire_blockhash();
    let mut all = vec![cu_limit()];
    all.extend_from_slice(ixs);
    let msg = Message::new_with_blockhash(&all, Some(&payer.pubkey()), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[payer]).unwrap();
    svm.send_transaction(tx)
}

pub fn ix<D: InstructionData, A: ToAccountMetas>(data: D, accounts: A) -> Instruction {
    Instruction::new_with_bytes(pid(), &data.data(), accounts.to_account_metas(None))
}

pub fn expect_err(r: TransactionResult, name: &str) {
    let e = r.expect_err("expected the transaction to fail");
    let logs = e.meta.logs.join("\n");
    assert!(logs.contains(name), "expected {name} in logs:\n{logs}");
}

pub struct User {
    pub kp: Keypair,
    pub usdc: Pk,
    pub yes: Pk,
    pub no: Pk,
}

pub struct Fx {
    pub svm: LiteSVM,
    pub creator: Keypair,
    pub market_id: u64,
    pub market: Pk,
    pub collateral: Pk,
    pub yes_mint: Pk,
    pub no_mint: Pk,
    pub vault: Pk,
    pub fee_vault: Pk,
    pub reading_market: Pk,
    pub fee_recipient: Keypair,
    pub fee_recipient_usdc: Pk,
    pub cus: Vec<(&'static str, u64)>,
}

pub fn token_account(mint: Pk, owner: Pk, amount: u64) -> Account {
    let mut data = vec![0u8; TokenAcc::LEN];
    TokenAcc::pack(
        TokenAcc {
            mint,
            owner,
            amount,
            state: AccountState::Initialized,
            ..Default::default()
        },
        &mut data,
    )
    .unwrap();
    Account {
        lamports: 2_039_280,
        data,
        owner: spl_token::ID,
        executable: false,
        rent_epoch: 0,
    }
}

pub fn terms(f: &Fx) -> MarketTerms {
    MarketTerms {
        open_ts: T0,
        start_pinned_at: T0,
        end_pinned_at: END_PINNED,
        template: Template::UpOrDown,
        reading_market: f.reading_market,
        fee_bps: None,
        initial_price_bps: 0,
        fee_recipient: f.fee_recipient.pubkey(),
    }
}

impl Fx {
    /// A funded creator and a collateral mint (6 decimals). No market yet.
    pub fn bare() -> Fx {
        let mut svm = LiteSVM::new();
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/deploy/predict_fork.so"
        );
        svm.add_program_from_file(pid(), path)
            .expect("run `anchor build` first: tests load target/deploy/predict_fork.so");
        let creator = Keypair::new();
        svm.airdrop(&creator.pubkey(), 100_000_000_000).unwrap();
        let collateral = Pk::new_unique();
        let mut mint = vec![0u8; Mint::LEN];
        Mint::pack(
            Mint {
                decimals: 6,
                is_initialized: true,
                ..Default::default()
            },
            &mut mint,
        )
        .unwrap();
        svm.set_account(
            collateral,
            Account {
                lamports: 1_461_600,
                data: mint,
                owner: spl_token::ID,
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
        let market_id = 7u64;
        let market = pda(&[b"market", &market_id.to_le_bytes()]);
        let fee_recipient = Keypair::new();
        let fee_recipient_usdc = Pk::new_unique();
        svm.set_account(
            fee_recipient_usdc,
            token_account(collateral, fee_recipient.pubkey(), 0),
        )
        .unwrap();
        set_clock(&mut svm, T0 - 10);
        Fx {
            svm,
            creator,
            market_id,
            market,
            collateral,
            yes_mint: pda(&[b"yes_mint", market.as_ref()]),
            no_mint: pda(&[b"no_mint", market.as_ref()]),
            vault: pda(&[b"vault", market.as_ref()]),
            fee_vault: pda(&[b"fee_vault", market.as_ref()]),
            reading_market: Pk::new_unique(),
            fee_recipient,
            fee_recipient_usdc,
            cus: vec![],
        }
    }

    pub fn init_ix(&self, t: MarketTerms) -> Instruction {
        ix(
            predict_fork::instruction::InitializeMarket {
                market_id: self.market_id,
                name: "$COIN higher in 5 minutes?".to_string(),
                terms: t,
            },
            predict_fork::accounts::InitializeMarket {
                authority: self.creator.pubkey(),
                market: self.market,
                collateral_mint: self.collateral,
                yes_mint: self.yes_mint,
                no_mint: self.no_mint,
                vault: self.vault,
                fee_vault: self.fee_vault,
                system_program: anchor_lang::system_program::ID,
                token_program: spl_token::ID,
            },
        )
    }

    pub fn try_create(&mut self, t: MarketTerms) -> TransactionResult {
        let (c, i) = (self.creator.insecure_clone(), self.init_ix(t));
        send(&mut self.svm, &c, &[i])
    }

    /// A market with the default terms: Up or down, 5% fee, 50/50.
    pub fn new() -> Fx {
        let mut f = Fx::bare();
        let t = terms(&f);
        f.try_create(t).unwrap();
        f
    }

    pub fn at(&mut self, ts: i64) {
        set_clock(&mut self.svm, ts);
    }

    pub fn market_state(&self) -> predict_fork::Market {
        let a = self.svm.get_account(&self.market).unwrap();
        predict_fork::Market::try_deserialize(&mut a.data.as_slice()).unwrap()
    }

    pub fn balance(&self, key: &Pk) -> u64 {
        match self.svm.get_account(key) {
            Some(a) if a.owner == spl_token::ID => TokenAcc::unpack(&a.data).unwrap().amount,
            _ => 0,
        }
    }

    pub fn supply(&self, mint: &Pk) -> u64 {
        Mint::unpack(&self.svm.get_account(mint).unwrap().data)
            .unwrap()
            .supply
    }

    pub fn user(&mut self, usdc: u64) -> User {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
        let (u, y, n) = (Pk::new_unique(), Pk::new_unique(), Pk::new_unique());
        self.svm
            .set_account(u, token_account(self.collateral, kp.pubkey(), usdc))
            .unwrap();
        self.svm
            .set_account(y, token_account(self.yes_mint, kp.pubkey(), 0))
            .unwrap();
        self.svm
            .set_account(n, token_account(self.no_mint, kp.pubkey(), 0))
            .unwrap();
        User {
            kp,
            usdc: u,
            yes: y,
            no: n,
        }
    }

    fn record(&mut self, label: &'static str, r: &TransactionResult) {
        if let Ok(m) = r {
            self.cus.push((label, m.compute_units_consumed));
        }
    }

    pub fn deposit(&mut self, u: &User, amount: u64) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::DepositLiquidity { amount },
            predict_fork::accounts::DepositLiquidity {
                signer: u.kp.pubkey(),
                market: self.market,
                collateral_mint: self.collateral,
                vault: self.vault,
                user_collateral: u.usdc,
                lp_position: pda(&[b"lp", self.market.as_ref(), u.kp.pubkey().as_ref()]),
                system_program: anchor_lang::system_program::ID,
                token_program: spl_token::ID,
            },
        );
        let r = send(&mut self.svm, &u.kp, &[i]);
        self.record("deposit_liquidity", &r);
        r
    }

    pub fn swap(
        &mut self,
        u: &User,
        d: SwapDirection,
        amount_in: u64,
        min_output: u64,
    ) -> TransactionResult {
        let i = self.swap_ix(u, d, amount_in, min_output);
        let r = send(&mut self.svm, &u.kp, &[i]);
        self.record("swap", &r);
        r
    }

    pub fn swap_ix(
        &self,
        u: &User,
        d: SwapDirection,
        amount_in: u64,
        min_output: u64,
    ) -> Instruction {
        ix(
            predict_fork::instruction::Swap {
                direction: d,
                amount_in,
                min_output,
            },
            predict_fork::accounts::Swap {
                signer: u.kp.pubkey(),
                market: self.market,
                collateral_mint: self.collateral,
                yes_mint: self.yes_mint,
                no_mint: self.no_mint,
                vault: self.vault,
                user_collateral: u.usdc,
                user_yes: u.yes,
                user_no: u.no,
                fee_vault: self.fee_vault,
                token_program: spl_token::ID,
            },
        )
    }

    /// Writes a Reading account the way the Readings program would leave it.
    pub fn put_reading(
        &mut self,
        reading_market: Pk,
        pinned_at: i64,
        price: u64,
        cap: Option<u64>,
        thin: bool,
        finalized: bool,
    ) -> Pk {
        self.put_reading_for(reading_market, Pk::new_unique(), pinned_at, price, cap, thin, finalized)
    }

    /// Like `put_reading`, for a named coin mint.
    pub fn put_reading_for(
        &mut self,
        reading_market: Pk,
        mint: Pk,
        pinned_at: i64,
        price: u64,
        cap: Option<u64>,
        thin: bool,
        finalized: bool,
    ) -> Pk {
        let (key, bump) = Pk::find_program_address(
            &[
                b"reading",
                reading_market.as_ref(),
                &pinned_at.to_le_bytes(),
            ],
            &readings::ID,
        );
        let r = Reading {
            market: reading_market,
            mint,
            pinned_at,
            opened_by: Pk::new_unique(),
            finalized,
            samples_closed: true,
            sample_count: if thin { 3 } else { 60 },
            empty_slices: if thin { 2 } else { 0 },
            thin,
            median_price: price,
            supply: 1_000_000_000_000_000,
            decimals: 6,
            mint_authority_revoked: cap.is_some(),
            market_cap_lamports: cap,
            finalized_at: pinned_at,
            pyth_price: 15_000_000_000,
            pyth_exponent: -8,
            pyth_publish_time: pinned_at,
            bump,
            log_bump: 255,
        };
        let mut data = Vec::new();
        r.try_serialize(&mut data).unwrap();
        self.svm
            .set_account(
                key,
                Account {
                    lamports: 3_000_000,
                    data,
                    owner: readings::ID,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        key
    }

    /// Both Readings for this market: start at `start`, end at `end` (median prices).
    pub fn put_readings(&mut self, start: u64, end: u64) -> (Pk, Pk) {
        let rm = self.reading_market;
        (
            self.put_reading(rm, T0, start, Some(1), false, true),
            self.put_reading(rm, END_PINNED, end, Some(1), false, true),
        )
    }

    pub fn settle_with(&mut self, signer: &Keypair, start: Pk, end: Pk) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::Settle {},
            predict_fork::accounts::Settle {
                signer: signer.pubkey(),
                market: self.market,
                start_reading: start,
                end_reading: end,
            },
        );
        let r = send(&mut self.svm, signer, &[i]);
        self.record("settle", &r);
        r
    }

    pub fn call_split(&mut self, signer: &Keypair) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::Split {},
            predict_fork::accounts::CallSplit {
                signer: signer.pubkey(),
                market: self.market,
            },
        );
        let r = send(&mut self.svm, signer, &[i]);
        self.record("split", &r);
        r
    }

    pub fn claim_ix(&self, u: &User) -> Instruction {
        ix(
            predict_fork::instruction::ClaimWinnings { amount: 0 },
            predict_fork::accounts::ClaimWinnings {
                signer: u.kp.pubkey(),
                market: self.market,
                collateral_mint: self.collateral,
                yes_mint: self.yes_mint,
                no_mint: self.no_mint,
                vault: self.vault,
                user_yes: u.yes,
                user_no: u.no,
                user_collateral: u.usdc,
                token_program: spl_token::ID,
            },
        )
    }

    pub fn claim(&mut self, u: &User) -> TransactionResult {
        let i = self.claim_ix(u);
        let r = send(&mut self.svm, &u.kp, &[i]);
        self.record("claim_winnings", &r);
        r
    }

    pub fn sweep(&mut self, signer: &Keypair) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::SweepFees {},
            predict_fork::accounts::SweepFees {
                signer: signer.pubkey(),
                market: self.market,
                fee_vault: self.fee_vault,
                recipient: self.fee_recipient_usdc,
                token_program: spl_token::ID,
            },
        );
        let r = send(&mut self.svm, signer, &[i]);
        self.record("sweep_fees", &r);
        r
    }

    pub fn claim_residuals(&mut self, u: &User) -> TransactionResult {
        let i = ix(
            predict_fork::instruction::ClaimLpResiduals {},
            predict_fork::accounts::ClaimLpResiduals {
                signer: u.kp.pubkey(),
                market: self.market,
                yes_mint: self.yes_mint,
                no_mint: self.no_mint,
                lp_position: pda(&[b"lp", self.market.as_ref(), u.kp.pubkey().as_ref()]),
                user_yes: u.yes,
                user_no: u.no,
                token_program: spl_token::ID,
            },
        );
        send(&mut self.svm, &u.kp, &[i])
    }

    pub fn withdraw_all(&mut self, u: &User) -> TransactionResult {
        let a = self
            .svm
            .get_account(&pda(&[b"lp", self.market.as_ref(), u.kp.pubkey().as_ref()]))
            .unwrap();
        let lp = predict_fork::LpPosition::try_deserialize(&mut a.data.as_slice()).unwrap();
        let i = ix(
            predict_fork::instruction::WithdrawLiquidity {
                shares_to_burn: lp.shares,
            },
            predict_fork::accounts::WithdrawLiquidity {
                signer: u.kp.pubkey(),
                market: self.market,
                collateral_mint: self.collateral,
                yes_mint: self.yes_mint,
                no_mint: self.no_mint,
                lp_position: pda(&[b"lp", self.market.as_ref(), u.kp.pubkey().as_ref()]),
                user_yes: u.yes,
                user_no: u.no,
                token_program: spl_token::ID,
            },
        );
        send(&mut self.svm, &u.kp, &[i])
    }
}
