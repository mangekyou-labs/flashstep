/** Sign In With Solana text, base58, and ed25519 verification. The server builds the text so `signMessage` wallets sign the same bytes `solana:signIn` wallets show. */
import { createPublicKey, verify } from "node:crypto";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export const base58 = {
  encode(bytes: Uint8Array): string {
    let zeros = 0;
    while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
    let n = 0n;
    for (const b of bytes) n = (n << 8n) | BigInt(b);
    let out = "";
    while (n > 0n) {
      out = ALPHABET[Number(n % 58n)] + out;
      n /= 58n;
    }
    return "1".repeat(zeros) + out;
  },
  decode(text: string): Uint8Array {
    let zeros = 0;
    while (zeros < text.length && text[zeros] === "1") zeros++;
    let n = 0n;
    for (const c of text) {
      const i = ALPHABET.indexOf(c);
      if (i < 0) throw new Error("not base58");
      n = n * 58n + BigInt(i);
    }
    const bytes: number[] = [];
    while (n > 0n) {
      bytes.unshift(Number(n & 0xffn));
      n >>= 8n;
    }
    return Uint8Array.from([...new Array<number>(zeros).fill(0), ...bytes]);
  },
};

export type SignInFields = { domain: string; address: string; nonce: string; issuedAt: string; expiresAt: string };

export const buildSignInMessage = (f: SignInFields): string =>
  [
    `${f.domain} wants you to sign in with your Solana account:`,
    f.address,
    "",
    "Sign in to Game day. This does not cost anything or send a transaction.",
    "",
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt}`,
    `Expiration Time: ${f.expiresAt}`,
  ].join("\n");

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function verifyWalletSignature(address: string, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    const raw = base58.decode(address);
    if (raw.length !== 32 || signature.length !== 64) return false;
    const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });
    return verify(null, message, key, signature);
  } catch {
    return false;
  }
}
