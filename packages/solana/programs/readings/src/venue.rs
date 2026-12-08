//! Reading a coin's own venue and its mint straight from account bytes. No CPI: the Crank can
//! only point at accounts, the program derives which accounts count.
use anchor_lang::prelude::*;
use game_day_math::price_from_reserves;

pub const PUMP_PROGRAM: Pubkey = Pubkey::from_str_const("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
pub const PUMP_AMM_PROGRAM: Pubkey = Pubkey::from_str_const("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
pub const WSOL_MINT: Pubkey = Pubkey::from_str_const("So11111111111111111111111111111111111111112");
pub const TOKEN_PROGRAM: Pubkey = Pubkey::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022_PROGRAM: Pubkey = Pubkey::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
/// Pyth receiver program that owns posted price updates.
pub const PYTH_RECEIVER: Pubkey = Pubkey::from_str_const("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// Pyth SOL/USD feed id.
pub const PYTH_SOL_USD_FEED: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39,
    0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];
const PRICE_UPDATE_V2: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];
const BONDING_CURVE_DISC: [u8; 8] = [23, 183, 248, 55, 96, 216, 172, 96];
const POOL_DISC: [u8; 8] = [241, 154, 109, 4, 17, 177, 109, 188];

/// Pump.fun bonding curve PDA of a mint.
pub fn curve_address(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"bonding-curve", mint.as_ref()], &PUMP_PROGRAM).0
}

/// The canonical PumpSwap pool of a mint: the pool `migrate` creates, index 0, creator the
/// Pump pool-authority PDA, quote WSOL. A pool anyone else makes derives to another address.
pub fn canonical_pool_address(mint: &Pubkey) -> Pubkey {
    let (authority, _) = Pubkey::find_program_address(&[b"pool-authority", mint.as_ref()], &PUMP_PROGRAM);
    Pubkey::find_program_address(
        &[b"pool", &0u16.to_le_bytes(), authority.as_ref(), mint.as_ref(), WSOL_MINT.as_ref()],
        &PUMP_AMM_PROGRAM,
    )
    .0
}

fn u64_at(d: &[u8], o: usize) -> Option<u64> {
    Some(u64::from_le_bytes(d.get(o..o + 8)?.try_into().ok()?))
}
fn key_at(d: &[u8], o: usize) -> Option<Pubkey> {
    Some(Pubkey::new_from_array(d.get(o..o + 32)?.try_into().ok()?))
}

/// What a bonding curve says.
#[derive(Debug, PartialEq, Eq)]
pub enum Curve {
    /// Still trading on the curve: a Sample price.
    Live(u64),
    /// `complete`: trades nowhere until migrated. Nothing is recorded.
    Complete,
}

/// Parse a bonding curve account (owner already checked). `None` if malformed or a coin that
/// gets no Stream market (Mayhem, or a quote other than SOL).
pub fn parse_curve(data: &[u8], decimals: u8) -> Option<Curve> {
    if data.get(..8)? != BONDING_CURVE_DISC {
        return None;
    }
    let (vt, vq) = (u64_at(data, 8)?, u64_at(data, 16)?);
    let complete = *data.get(48)? != 0;
    let mayhem = *data.get(81)? != 0;
    let quote_mint = key_at(data, 83)?;
    if mayhem || (quote_mint != Pubkey::default() && quote_mint != WSOL_MINT) {
        return None;
    }
    if complete {
        return Some(Curve::Complete);
    }
    price_from_reserves(vq.into(), vt.into(), decimals).map(Curve::Live)
}

/// The fields of a PumpSwap pool the program checks.
pub struct Pool {
    pub base_mint: Pubkey,
    pub quote_mint: Pubkey,
    pub base_vault: Pubkey,
    pub quote_vault: Pubkey,
    pub virtual_quote: i128,
    pub mayhem: bool,
}

pub fn parse_pool(data: &[u8]) -> Option<Pool> {
    if data.get(..8)? != POOL_DISC {
        return None;
    }
    Some(Pool {
        base_mint: key_at(data, 43)?,
        quote_mint: key_at(data, 75)?,
        base_vault: key_at(data, 139)?,
        quote_vault: key_at(data, 171)?,
        mayhem: *data.get(243)? != 0,
        virtual_quote: i128::from_le_bytes(data.get(245..261)?.try_into().ok()?),
    })
}

/// Pool price from its two vault balances plus virtual quote reserves (can be negative).
pub fn pool_price(pool: &Pool, base_amount: u64, quote_amount: u64, decimals: u8) -> Option<u64> {
    let eff = i128::from(quote_amount).checked_add(pool.virtual_quote)?;
    let eff = u128::try_from(eff).ok()?;
    price_from_reserves(eff, base_amount.into(), decimals)
}

/// Amount held by an SPL token account (Token or Token-2022).
pub fn token_amount(data: &[u8]) -> Option<u64> {
    u64_at(data, 64)
}

/// A mint's supply, decimals and whether anyone can still mint.
pub struct MintInfo {
    pub supply: u64,
    pub decimals: u8,
    pub authority_revoked: bool,
}

pub fn parse_mint(data: &[u8]) -> Option<MintInfo> {
    if data.len() < 82 {
        return None;
    }
    let tag = u32::from_le_bytes(data[0..4].try_into().ok()?);
    Some(MintInfo { supply: u64_at(data, 36)?, decimals: data[44], authority_revoked: tag == 0 })
}

/// A Pyth SOL/USD update as the program reads it.
pub struct PythPrice {
    pub price: i64,
    pub exponent: i32,
    pub publish_time: i64,
}

/// Parse a `PriceUpdateV2` for SOL/USD that is fully verified. Owner is checked by the caller.
pub fn parse_pyth_sol_usd(data: &[u8]) -> Option<PythPrice> {
    if data.get(..8)? != PRICE_UPDATE_V2 {
        return None;
    }
    // 8 disc + 32 write authority, then VerificationLevel: Partial{u8} = tag 0, Full = tag 1.
    let (full, mut o) = match *data.get(40)? {
        0 => (false, 42),
        1 => (true, 41),
        _ => return None,
    };
    if !full || data.get(o..o + 32)? != PYTH_SOL_USD_FEED {
        return None;
    }
    o += 32;
    let price = i64::from_le_bytes(data.get(o..o + 8)?.try_into().ok()?);
    let exponent = i32::from_le_bytes(data.get(o + 16..o + 20)?.try_into().ok()?);
    let publish_time = i64::from_le_bytes(data.get(o + 20..o + 28)?.try_into().ok()?);
    if price <= 0 {
        return None;
    }
    Some(PythPrice { price, exponent, publish_time })
}
