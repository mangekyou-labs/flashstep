//! Export a disposable, seeded market for the Game-day loopback validator.
mod common;
use anchor_lang::solana_program::{
    instruction::AccountMeta, program_option::COption, program_pack::Pack,
};
use anchor_spl::token::spl_token::state::Account as TokenAccount;
use base64::{engine::general_purpose::STANDARD, Engine};
use common::*;
use predict_fork::{accounts as a, instruction as i};
use serde_json::json;
use solana_keypair::Keypair;
use solana_signer::Signer;
use std::{
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

#[test]
#[ignore = "exports accounts for a manually started loopback validator"]
fn export_local_screen() {
    let out = std::env::var("FORK_LOCAL_BOOTSTRAP_DIR").expect("set FORK_LOCAL_BOOTSTRAP_DIR");
    let out = Path::new(&out);
    let accounts = out.join("accounts");
    fs::create_dir_all(&accounts).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    let mut f = Fx::bare();
    let mut t = terms(&f);
    let settled = std::env::var_os("FORK_LOCAL_BOOTSTRAP_SETTLED").is_some();
    let trading_at = if settled { now - 600 } else { now };
    t.open_ts = trading_at - 10;
    t.start_pinned_at = t.open_ts;
    t.end_pinned_at = t.start_pinned_at + 330;
    f.at(t.open_ts - 1);
    let (start, end) = (t.start_pinned_at, t.end_pinned_at);
    f.try_create(t).unwrap();
    let lp = f.user(1_000 * USDC);
    f.at(trading_at);
    f.deposit(&lp, 1_000 * USDC).unwrap();

    let trader = Keypair::new();
    let sponsor = Keypair::new();
    let associated = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        .parse()
        .unwrap();
    let token: Pk = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        .parse()
        .unwrap();
    let ata = |owner: Pk, mint: Pk| {
        Pk::find_program_address(
            &[owner.as_ref(), token.as_ref(), mint.as_ref()],
            &associated,
        )
        .0
    };
    let trader_usdc = ata(trader.pubkey(), f.collateral);
    let sponsor_usdc = ata(sponsor.pubkey(), f.collateral);
    f.svm
        .set_account(
            trader_usdc,
            token_account(f.collateral, trader.pubkey(), 1_525 * USDC),
        )
        .unwrap();
    f.svm
        .set_account(
            sponsor_usdc,
            token_account(f.collateral, sponsor.pubkey(), 0),
        )
        .unwrap();
    // The Trader starts with enough SOL to exist, and the sponsor pays all fees and rent.
    let trader_address = trader.pubkey();
    f.svm.airdrop(&trader_address, 10_000_000).unwrap();
    f.svm.airdrop(&sponsor.pubkey(), 1_000_000_000).unwrap();
    let mut keys = vec![
        f.market,
        f.collateral,
        f.yes_mint,
        f.no_mint,
        f.vault,
        f.fee_vault,
        trader_address,
        sponsor.pubkey(),
        trader_usdc,
        sponsor_usdc,
    ];
    let share_mint = pda(&[b"share_mint"]);
    keys.extend(seed_vault(
        &mut f,
        &trader,
        trader_usdc,
        ata(trader_address, share_mint),
        trading_at,
    ));
    let trader = if settled {
        let user = User {
            kp: trader,
            usdc: trader_usdc,
            yes: ata(trader_address, f.yes_mint),
            no: ata(trader_address, f.no_mint),
        };
        for (key, mint) in [(user.yes, f.yes_mint), (user.no, f.no_mint)] {
            let mut account = token_account(mint, trader_address, 0);
            let mut data = TokenAccount::unpack(&account.data).unwrap();
            data.close_authority = COption::Some(sponsor.pubkey());
            TokenAccount::pack(data, &mut account.data).unwrap();
            let mut payer = f.svm.get_account(&sponsor.pubkey()).unwrap();
            payer.lamports -= account.lamports;
            f.svm.set_account(sponsor.pubkey(), payer).unwrap();
            f.svm.set_account(key, account).unwrap();
            keys.push(key);
        }
        f.swap(&user, SwapDirection::UsdcToYes, 5 * USDC, 1)
            .unwrap();
        let s = f.put_reading(f.reading_market, start, 100, Some(1), false, true);
        let e = f.put_reading(f.reading_market, end, 110, Some(1), false, true);
        f.at(end);
        f.settle_with(&sponsor, s, e).unwrap();
        keys.extend([s, e]);
        user.kp
    } else {
        trader
    };
    for key in keys {
        let a = f.svm.get_account(&key).unwrap();
        let value = json!({ "pubkey": key.to_string(), "account": {
            "lamports": a.lamports, "data": [STANDARD.encode(&a.data), "base64"], "owner": a.owner.to_string(),
            "executable": a.executable, "rentEpoch": 0, "space": a.data.len(),
        }});
        fs::write(accounts.join(format!("{key}.json")), value.to_string()).unwrap();
    }
    let hex = |kp: Keypair| {
        kp.secret_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    };
    fs::write(out.join("local.env"), format!("export FORK_LOCAL_MARKET_ID={}\nexport FORK_LOCAL_COLLATERAL={}\nexport FORK_LOCAL_TRADER_SEED={}\nexport FORK_LOCAL_SPONSOR_SEED={}\n", f.market_id, f.collateral, hex(trader), hex(sponsor))).unwrap();
}

fn seed_vault(
    f: &mut Fx,
    trader: &Keypair,
    trader_usdc: Pk,
    trader_shares: Pk,
    trading_at: i64,
) -> Vec<Pk> {
    let payer = f.creator.insecure_clone();
    let authority = payer.pubkey();
    let owner = trader.pubkey();
    let token_program = anchor_spl::token::ID;
    let system_program = anchor_lang::system_program::ID;
    let vault = pda(&[b"vault_state"]);
    let share_mint = pda(&[b"share_mint"]);
    let usdc = pda(&[b"vault_usdc"]);
    let queue_usdc = pda(&[b"queue_usdc"]);
    let share_escrow = pda(&[b"share_escrow"]);
    let allow = pda(&[b"allow", owner.as_ref()]);
    let entry = pda(&[b"qdep", owner.as_ref()]);
    let epoch_end = trading_at - 30;
    f.at(epoch_end - 30);
    let init = ix(
        i::InitializeVault {
            authority,
            opener: authority,
            product_recipient: authority,
            tvl_cap: 10_000 * USDC,
            first_epoch_end_ts: epoch_end,
        },
        a::InitializeVault {
            payer: authority,
            vault,
            collateral_mint: f.collateral,
            share_mint,
            usdc,
            queue_usdc,
            share_escrow,
            token_program,
            system_program,
        },
    );
    let allow_trader = ix(
        i::AllowDepositor { key: owner },
        a::AllowDepositor {
            authority,
            vault,
            allow,
            system_program,
        },
    );
    send(&mut f.svm, &payer, &[init, allow_trader]).unwrap();
    f.svm
        .set_account(trader_shares, token_account(share_mint, owner, 0))
        .unwrap();

    let deposit_accounts = || a::RequestDeposit {
        owner,
        vault,
        user_usdc: trader_usdc,
        queue_usdc,
        vault_usdc: usdc,
        entry,
        allow,
        system_program,
        token_program,
    };
    let deposit = ix(
        i::RequestDeposit {
            amount: 1_000 * USDC,
        },
        deposit_accounts(),
    );
    send(&mut f.svm, trader, &[deposit]).unwrap();
    f.at(epoch_end);
    let mut roll = ix(
        i::RollEpoch {
            n_deposits: 1,
            finish: true,
        },
        a::RollEpoch {
            caller: authority,
            vault,
            share_mint,
            usdc,
            queue_usdc,
            share_escrow,
            token_program,
        },
    );
    roll.accounts.extend([
        AccountMeta::new(entry, false),
        AccountMeta::new(owner, false),
        AccountMeta::new(trader_shares, false),
    ]);
    send(&mut f.svm, &payer, &[roll]).unwrap();
    f.at(trading_at);
    let queued = ix(i::RequestDeposit { amount: 25 * USDC }, deposit_accounts());
    send(&mut f.svm, trader, &[queued]).unwrap();
    vec![
        vault,
        share_mint,
        usdc,
        queue_usdc,
        share_escrow,
        trader_shares,
        allow,
        entry,
    ]
}
