import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPrivyVerifier } from "../src/privy.ts";
import { APP_ID, mintIdentityToken, privyKeys } from "./privy-token.ts";

const WALLET = "11111111111111111111111111111112";
const keys = privyKeys();
const verify = createPrivyVerifier({ appId: APP_ID, verificationKey: keys.pem });

describe("verifying a Privy identity token without the app secret", () => {
  it("returns the user and the embedded Solana wallets linked to them", () => {
    expect(verify(mintIdentityToken(keys.privateKey, [WALLET]))).toEqual({ userId: "did:privy:user1", wallets: [WALLET] });
  });

  it("ignores linked accounts that are not embedded Solana wallets", () => {
    const linked = [
      { type: "wallet", address: "ext", chain_type: "solana", wallet_client_type: "phantom" },
      { type: "wallet", address: "0xabc", chain_type: "ethereum", wallet_client_type: "privy" },
      { type: "email", address: "a@b.c" },
      { type: "wallet", address: WALLET, chain_type: "solana", wallet_client_type: "privy" },
    ];
    const token = mintIdentityToken(keys.privateKey, [], { claims: { linked_accounts: JSON.stringify(linked) } });
    expect(verify(token).wallets).toEqual([WALLET]);
  });

  it.each([
    ["a token signed by another key", () => mintIdentityToken(privyKeys().privateKey, [WALLET])],
    ["another app's token", () => mintIdentityToken(keys.privateKey, [WALLET], { claims: { aud: "other-app" } })],
    ["another issuer", () => mintIdentityToken(keys.privateKey, [WALLET], { claims: { iss: "evil.example" } })],
    ["an expired token", () => mintIdentityToken(keys.privateKey, [WALLET], { claims: { exp: 1_000 } })],
    ["a token with no expiry", () => mintIdentityToken(keys.privateKey, [WALLET], { claims: { exp: undefined } })],
    ["a token that is not yet valid", () => mintIdentityToken(keys.privateKey, [WALLET], { claims: { nbf: Math.floor(Date.now() / 1000) + 600 } })],
    ["a token with another algorithm", () => mintIdentityToken(keys.privateKey, [WALLET], { header: { alg: "none" } })],
    ["a token without the linked accounts claim", () => mintIdentityToken(keys.privateKey, [WALLET], { claims: { linked_accounts: undefined } })],
    ["a token with unreadable linked accounts", () => mintIdentityToken(keys.privateKey, [WALLET], { claims: { linked_accounts: "{" } })],
    ["not a token", () => "nope"],
    ["an empty string", () => ""],
  ])("refuses %s", (_name, make) => {
    expect(() => verify(make())).toThrow();
  });

  it("refuses to be built from something that is not an ES256 public key", () => {
    expect(() => createPrivyVerifier({ appId: APP_ID, verificationKey: "junk" })).toThrow();
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(() => createPrivyVerifier({ appId: APP_ID, verificationKey: rsa })).toThrow();
  });
});
