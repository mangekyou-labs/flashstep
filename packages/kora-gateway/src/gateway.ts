/**
 * The browser-facing sponsorship gateway. It speaks Kora's JSON-RPC for exactly two methods, `getPayerSigner` and
 * `signTransaction`, forwards them to a private Kora with the API key kept here, and signs nothing it has not vetted.
 * It answers one method itself, `getClaimTerms`: what a Trader's claim must give back to the sponsor.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createHash } from "node:crypto";
import { type Address, isAddress, getTransactionDecoder } from "@solana/kit";
import type { Config } from "./config.ts";
import type { Reservation } from "./budget.ts";
import { record } from "./json.ts";
import type { PrivyIdentity, PrivyVerifier } from "./privy.ts";
import { vetTransaction, type VetContext } from "./vet.ts";

/** What the gateway takes from the operator's `Config`, plus the pieces that `main.ts` wires up. */
export type GatewayConfig = Pick<Config, "port" | "koraUrl" | "koraApiKey" | "payer" | "allowedOrigins" | "collateralMint" | "maxComputeUnits" | "allowMemo"> & {
  findMarket: VetContext["findMarket"];
  budget: { reserve(wallet: string, lamports: bigint, atas: number, message: string): Reservation | Promise<Reservation> };
  /** Verifies the Privy identity token the browser sends. Throws unless it is valid for this app. */
  authenticate: PrivyVerifier;
  /** Whether a token account already exists, so only accounts the sponsor would create count against the cap. */
  accountExists(a: Address): Promise<boolean>;
  /** The base units a token account holds, 0 if it does not exist. Throws if the chain cannot be read. */
  tokenBalance: VetContext["tokenBalance"];
  claimTerms: VetContext["claimTerms"];
  /** Unix seconds. */
  now: () => number;
  fetchFn?: typeof fetch;
};

const MAX_BODY = 64 * 1024;
const NOT_LINKED = "The Trader is not the embedded wallet linked to your account.";

class RpcError extends Error {
  code: number;
  status: number;
  constructor(code: number, message: string, status = 200) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function startGateway(c: GatewayConfig): Promise<Server> {
  const doFetch = c.fetchFn ?? fetch;

  async function kora(method: string, params: unknown): Promise<Record<string, unknown>> {
    const response = await doFetch(c.koraUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...(c.koraApiKey ? { "x-api-key": c.koraApiKey } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new RpcError(-32000, "The sponsor is unavailable.", 502);
    });
    const reply: unknown = await response.json().catch(() => null);
    if (!record(reply)) throw new RpcError(-32000, "The sponsor is unavailable.", 502);
    if (reply.error !== undefined) {
      throw new RpcError(-32000, `Kora ${method}: ${record(reply.error) && typeof reply.error.message === "string" ? reply.error.message : "refused"}`);
    }
    if (!record(reply.result)) throw new RpcError(-32000, "The sponsor is unavailable.", 502);
    return reply.result;
  }

  async function payer(): Promise<{ signer_address: Address; payment_address: unknown }> {
    const result = await kora("getPayerSigner", []);
    const address = result.signer_address as Address;
    if (address !== c.payer) throw new RpcError(-32000, "Kora reported a payer other than the configured one.", 502);
    return { signer_address: address, payment_address: result.payment_address };
  }

  /** Eligibility: a valid Privy identity token for this app. Fails closed. */
  function identify(authorization: string | undefined) {
    const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
    if (!token) throw new RpcError(-32001, "Sign in to use the demo fee sponsor.");
    try {
      return c.authenticate(token);
    } catch {
      throw new RpcError(-32001, "Sign in again to use the demo fee sponsor.");
    }
  }

  async function signTransaction(params: unknown, who: PrivyIdentity) {
    if (!record(params) || typeof params.transaction !== "string") throw new RpcError(-32602, "transaction is required");
    const pin = c.payer;
    if (params.signer_key !== pin) throw new RpcError(-32602, "signer_key must be the payer returned by getPayerSigner");
    const vetted = await vetTransaction(params.transaction, {
      payer: pin, wallets: who.wallets, collateralMint: c.collateralMint, maxComputeUnits: c.maxComputeUnits, allowMemo: c.allowMemo, findMarket: c.findMarket,
      tokenBalance: c.tokenBalance, claimTerms: c.claimTerms, now: c.now(),
    });
    if (!vetted.ok) throw vetted.notLinked ? new RpcError(-32001, NOT_LINKED) : new RpcError(-32003, `Not sponsored: ${vetted.reason}`);
    const missing = vetted.kind === "memo" ? [] : (await Promise.all(vetted.atas.map(async a => ((await c.accountExists(a).catch(() => false)) ? null : a)))).filter(Boolean);
    const message = getTransactionDecoder().decode(Buffer.from(params.transaction, "base64")).messageBytes;
    const digest = createHash("sha256").update(new Uint8Array(message)).digest("hex");
    const reservation = await c.budget.reserve(vetted.trader, vetted.maxLamports, missing.length, digest);
    if (!reservation.ok) throw new RpcError(-32004, `Not sponsored: ${reservation.reason}`);
    try {
      // Sign-only, and Kora's simulation runs without signature checks: the gateway has verified the Trader's signature.
      const result = await kora("signTransaction", { transaction: params.transaction, signer_key: pin, sig_verify: false });
      if (typeof result.signed_transaction !== "string" || result.signer_pubkey !== pin) throw new RpcError(-32000, "Kora returned an unexpected result.", 502);
      return { signed_transaction: result.signed_transaction, signer_pubkey: result.signer_pubkey };
    } catch (error) {
      reservation.release();
      throw error;
    }
  }

  /** Only for the Trader's own wallet and a resolved Stream market, so nobody can have the gateway look up anything else. */
  async function claimTerms(params: unknown, who: PrivyIdentity) {
    if (!record(params) || typeof params.trader !== "string" || typeof params.market !== "string" || !isAddress(params.trader) || !isAddress(params.market)) {
      throw new RpcError(-32602, "trader and market are required");
    }
    const { trader, market } = params;
    if (!who.wallets.includes(trader)) throw new RpcError(-32001, NOT_LINKED);
    const known = await c.findMarket(market).catch(() => {
      throw new RpcError(-32000, "Not sponsored: the market could not be read, try again");
    });
    if (!known?.resolved) throw new RpcError(-32003, "Not sponsored: this is not a resolved Stream market");
    const terms = await c.claimTerms(trader, market).catch((e: Error) => {
      throw new RpcError(-32003, `Not sponsored: ${e.message}`);
    });
    return { missing: terms.missing, refund_lamports: String(terms.refundLamports) };
  }

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const allowed = origin !== undefined && c.allowedOrigins.includes(origin);
    const base = { "cache-control": "no-store", ...(allowed ? { "access-control-allow-origin": origin, vary: "Origin" } : {}) };
    const send = (status: number, body?: unknown, extra: Record<string, string> = {}) =>
      void res.writeHead(status, { ...base, ...extra, ...(body === undefined ? {} : { "content-type": "application/json" }) }).end(body === undefined ? undefined : JSON.stringify(body));
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/health") return send(200, { ok: true });
    if (origin !== undefined && !allowed) return send(403, { error: "origin not allowed" });
    if (req.method === "OPTIONS") return send(204, undefined, { "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "600" });
    if (req.method !== "POST" || path !== "/") return send(404, { error: "not found" });

    let id: unknown = null;
    try {
      const body = await readBody(req);
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        throw new RpcError(-32700, "Parse error", 400);
      }
      if (!record(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") throw new RpcError(-32600, "Invalid request");
      id = message.id ?? null;
      if (message.method === "getPayerSigner") {
        identify(req.headers.authorization);
        return send(200, { jsonrpc: "2.0", id, result: await payer() });
      }
      if (message.method === "getClaimTerms") return send(200, { jsonrpc: "2.0", id, result: await claimTerms(message.params, identify(req.headers.authorization)) });
      if (message.method === "signTransaction") return send(200, { jsonrpc: "2.0", id, result: await signTransaction(message.params, identify(req.headers.authorization)) });
      throw new RpcError(-32601, "Method not found");
    } catch (error) {
      if (error instanceof RpcError) return send(error.status, { jsonrpc: "2.0", id, error: { code: error.code, message: error.message } });
      return send(500, { jsonrpc: "2.0", id, error: { code: -32603, message: "Internal error" } });
    }
  });
  await new Promise<void>(resolve => server.listen(c.port, resolve));
  return server;
}

async function readBody(req: IncomingMessage): Promise<string> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_BODY) throw new RpcError(-32600, "Request too large", 413);
  }
  return raw;
}
