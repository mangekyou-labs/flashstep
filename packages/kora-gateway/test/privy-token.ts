import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";

export const APP_ID = "test-privy-app";

/** A throwaway ES256 key pair like the one Privy signs with. `pem` is what an operator copies from the dashboard. */
export function privyKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { privateKey, pem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}

const b64 = (v: Buffer | object) => (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString("base64url");

/** Mints a Privy identity token. Override any claim to build what the gateway must refuse. */
export function mintIdentityToken(key: KeyObject, wallets: string[], over: { claims?: Record<string, unknown>; header?: Record<string, unknown>; now?: number } = {}) {
  const now = over.now ?? Math.floor(Date.now() / 1000);
  const linked = wallets.map(address => ({ type: "wallet", address, chain_type: "solana", wallet_client_type: "privy", connector_type: "embedded" }));
  const claims = { sub: "did:privy:user1", iss: "privy.io", aud: APP_ID, iat: now, exp: now + 3600, linked_accounts: JSON.stringify(linked), ...over.claims };
  const signing = `${b64({ alg: "ES256", typ: "JWT", ...over.header })}.${b64(claims)}`;
  return `${signing}.${b64(sign("sha256", Buffer.from(signing), { key, dsaEncoding: "ieee-p1363" }))}`;
}

export const publicKeyOf = (key: KeyObject) => createPublicKey(key).export({ type: "spki", format: "pem" }).toString();
