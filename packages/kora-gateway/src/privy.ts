/**
 * Offline verification of a Privy identity token. The token is an ES256 JWT that Privy signs for your app. It carries
 * the user's DID in `sub` and their linked accounts in `linked_accounts`, so the gateway can check a wallet claim
 * with only Privy's public verification key (Privy dashboard, Configuration > App settings > Basics). No app secret
 * is held here. An access token carries no wallet, which is why the browser sends the identity token instead.
 */
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { record } from "./json.ts";

export type PrivyIdentity = { userId: string; /** Embedded Solana wallet addresses linked to the user. */ wallets: string[] };
export type PrivyVerifier = (identityToken: string) => PrivyIdentity;

export function createPrivyVerifier(c: { appId: string; verificationKey: string; /** Unix seconds. */ now?: () => number }): PrivyVerifier {
  // Dashboards and env files often hold the PEM with literal "\n" sequences.
  const key: KeyObject = createPublicKey(c.verificationKey.replace(/\\n/g, "\n"));
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("the Privy verification key must be an ES256 (P-256) public key");
  const now = c.now ?? (() => Date.now() / 1000);

  return token => {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) throw new Error("not a JWT");
    const [header, payload, signature] = parts.map(p => Buffer.from(p, "base64url"));
    const head: unknown = JSON.parse(header.toString("utf8"));
    if (!record(head) || head.alg !== "ES256") throw new Error("the token is not ES256");
    if (!verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key, dsaEncoding: "ieee-p1363" }, signature)) throw new Error("bad signature");

    const claims: unknown = JSON.parse(payload.toString("utf8"));
    if (!record(claims)) throw new Error("bad claims");
    if (claims.iss !== "privy.io" || claims.aud !== c.appId) throw new Error("the token is not for this app");
    if (typeof claims.exp !== "number" || claims.exp <= now()) throw new Error("the token has expired");
    if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now())) throw new Error("the token is not valid yet");
    if (typeof claims.sub !== "string" || !claims.sub) throw new Error("the token has no subject");
    if (typeof claims.linked_accounts !== "string") throw new Error("the token has no linked accounts: enable identity tokens in the Privy dashboard");

    const linked: unknown = JSON.parse(claims.linked_accounts);
    if (!Array.isArray(linked)) throw new Error("bad linked accounts");
    const wallets = linked.flatMap(a =>
      record(a) && a.type === "wallet" && a.chain_type === "solana" && a.wallet_client_type === "privy" && typeof a.address === "string" ? [a.address] : []);
    return { userId: claims.sub, wallets };
  };
}
