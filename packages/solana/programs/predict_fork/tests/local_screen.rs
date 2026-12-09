//! Export a disposable, seeded market for the Game-day loopback validator.
mod common;
use base64::{engine::general_purpose::STANDARD, Engine};
use common::*;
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
    t.open_ts = now - 10;
    t.start_pinned_at = now - 10;
    t.end_pinned_at = t.start_pinned_at + 330;
    f.at(t.open_ts - 1);
    f.try_create(t).unwrap();
    let lp = f.user(1_000 * USDC);
    f.at(now);
    f.deposit(&lp, 1_000 * USDC).unwrap();

    let trader = Keypair::new();
    let sponsor = Keypair::new();
    let associated = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        .parse()
        .unwrap();
    let token: Pk = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        .parse()
        .unwrap();
    let ata = |owner: Pk| {
        Pk::find_program_address(
            &[owner.as_ref(), token.as_ref(), f.collateral.as_ref()],
            &associated,
        )
        .0
    };
    let trader_usdc = ata(trader.pubkey());
    let sponsor_usdc = ata(sponsor.pubkey());
    f.svm
        .set_account(
            trader_usdc,
            token_account(f.collateral, trader.pubkey(), 500 * USDC),
        )
        .unwrap();
    f.svm
        .set_account(
            sponsor_usdc,
            token_account(f.collateral, sponsor.pubkey(), 0),
        )
        .unwrap();
    // The Trader starts with enough SOL to exist, and the sponsor pays all fees and rent.
    f.svm.airdrop(&trader.pubkey(), 1_000_000).unwrap();
    f.svm.airdrop(&sponsor.pubkey(), 1_000_000_000).unwrap();
    for key in [
        f.market,
        f.collateral,
        f.yes_mint,
        f.no_mint,
        f.vault,
        f.fee_vault,
        trader.pubkey(),
        sponsor.pubkey(),
        trader_usdc,
        sponsor_usdc,
    ] {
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
