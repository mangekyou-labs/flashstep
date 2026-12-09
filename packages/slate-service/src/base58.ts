const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits: number[] = [];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  return "1".repeat(zeros) + digits.reverse().map(d => ALPHABET[d]).join("");
}

/** The 32-byte owner key at `offset` of a Jupiter Position account's data (UNVERIFIED offset: set from the IDL before launch). */
export const positionOwnerAt =
  (offset: number) =>
  (data: Uint8Array): string | null =>
    data.length >= offset + 32 ? base58(data.subarray(offset, offset + 32)) : null;
