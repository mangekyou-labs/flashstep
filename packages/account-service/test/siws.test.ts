import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { base58, buildSignInMessage, verifyWalletSignature } from "../src/siws.ts";

function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return { address: base58.encode(raw), signBytes: (m: Uint8Array) => new Uint8Array(sign(null, m, privateKey)) };
}

const fields = (address: string) => ({
  domain: "game.example",
  address,
  nonce: "n0nce",
  issuedAt: "2026-12-09T10:00:00.000Z",
  expiresAt: "2026-12-09T10:05:00.000Z",
});

describe("base58", () => {
  it("round-trips, keeping leading zero bytes", () => {
    const bytes = Uint8Array.from([0, 0, 1, 2, 255]);
    expect(base58.encode(bytes)).toBe("11" + base58.encode(Uint8Array.from([1, 2, 255])));
    expect([...base58.decode(base58.encode(bytes))]).toEqual([...bytes]);
  });
  it("decodes a known value", () => {
    expect(base58.encode(new TextEncoder().encode("hello"))).toBe("Cn8eVZg");
  });
});

describe("sign-in message", () => {
  it("is the Sign In With Solana text the wallet shows", () => {
    expect(buildSignInMessage(fields("ADDR"))).toBe(
      [
        "game.example wants you to sign in with your Solana account:",
        "ADDR",
        "",
        "Sign in to Game day. This does not cost anything or send a transaction.",
        "",
        "Nonce: n0nce",
        "Issued At: 2026-12-09T10:00:00.000Z",
        "Expiration Time: 2026-12-09T10:05:00.000Z",
      ].join("\n"),
    );
  });
});

describe("verifyWalletSignature", () => {
  it("accepts the owner's signature over the message bytes (the signMessage fallback)", () => {
    const w = wallet();
    const msg = new TextEncoder().encode(buildSignInMessage(fields(w.address)));
    expect(verifyWalletSignature(w.address, msg, w.signBytes(msg))).toBe(true);
  });
  it("rejects another wallet's signature and a tampered message", () => {
    const a = wallet();
    const b = wallet();
    const msg = new TextEncoder().encode("hi");
    expect(verifyWalletSignature(a.address, msg, b.signBytes(msg))).toBe(false);
    expect(verifyWalletSignature(a.address, new TextEncoder().encode("ho"), a.signBytes(msg))).toBe(false);
  });
  it("rejects garbage instead of throwing", () => {
    expect(verifyWalletSignature("not-an-address", new Uint8Array(1), new Uint8Array(64))).toBe(false);
  });
});
