//! Prints the bonding curve and canonical PumpSwap pool addresses of mints given as args.
use readings::venue::{canonical_pool_address, curve_address};
fn main() {
    for a in std::env::args().skip(1) {
        let m: anchor_lang::prelude::Pubkey = a.parse().expect("mint pubkey");
        println!("{a} {} {}", curve_address(&m), canonical_pool_address(&m));
    }
}
