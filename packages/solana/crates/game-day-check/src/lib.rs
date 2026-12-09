//! C-ABI wrapper so the browser runs the same `game-day-math` the program uses, with no JS glue.
//!
//! Input (little endian): pinned_at i64, claimed sample_count u16, empty_slices u8, thin u8,
//! median u64, n u32, then n x (timestamp i64, price u64).
//! Output of `check_reading`: 0 agrees, 1 median, 2 sample count, 3 empty slices, 4 thin, 255 bad input.
//! `topup_units(shares)` is the mock USDC owed on a Split.
use game_day_math::check::{check_reading, topup_units as topup, Claimed, Mismatch};

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` and `len` must come from a prior `alloc(len)`.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len));
}

pub fn check_bytes(b: &[u8]) -> u32 {
    const HEAD: usize = 8 + 2 + 1 + 1 + 8 + 4;
    if b.len() < HEAD {
        return 255;
    }
    let i64_at = |o: usize| i64::from_le_bytes(b[o..o + 8].try_into().unwrap());
    let u64_at = |o: usize| u64::from_le_bytes(b[o..o + 8].try_into().unwrap());
    let n = u32::from_le_bytes(b[20..24].try_into().unwrap()) as usize;
    if b.len() != HEAD + n * 16 {
        return 255;
    }
    let claimed = Claimed { sample_count: u16::from_le_bytes([b[8], b[9]]), empty_slices: b[10], thin: b[11] == 1, median_price: u64_at(12) };
    let samples: Vec<(i64, u64)> = (0..n).map(|i| (i64_at(HEAD + i * 16), u64_at(HEAD + i * 16 + 8))).collect();
    match check_reading(&samples, i64_at(0), &claimed) {
        Ok(()) => 0,
        Err(Mismatch::Median) => 1,
        Err(Mismatch::SampleCount) => 2,
        Err(Mismatch::EmptySlices) => 3,
        Err(Mismatch::Thin) => 4,
    }
}

/// # Safety
/// `ptr..ptr+len` must be readable memory.
#[no_mangle]
pub unsafe extern "C" fn check_reading_bytes(ptr: *const u8, len: usize) -> u32 {
    check_bytes(std::slice::from_raw_parts(ptr, len))
}

#[no_mangle]
pub extern "C" fn topup_units(shares_units: u64) -> u64 {
    topup(shares_units)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_malformed_input() {
        assert_eq!(check_bytes(&[0; 5]), 255);
        let mut b = vec![0u8; 24];
        b[20] = 3; // claims 3 samples, has none
        assert_eq!(check_bytes(&b), 255);
    }
}
