/**
 * The browser-facing sponsorship gateway. It speaks Kora's JSON-RPC for exactly two methods, `getPayerSigner` and
 * `signTransaction`, forwards them to a private Kora with the API key kept here, and signs nothing it has not vetted.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Address } from "@solana/kit";
import type { createBudget } from "./budget.ts";
import { vetTransaction, type VetContext } from "./vet.ts";

export type GatewayConfig = {
  port: number;
  /** The private Kora JSON-RPC URL. */
  koraUrl: string;
  koraApiKey?: string;
  /** If set, Kora must report this payer. Otherwise the first payer Kora reports is pinned. */
  payer?: Address;
  allowedOrigins: readonly string[];
  collateralMint: Address;
  maxComputeUnits: number;
  allowMemo: boolean;
  findMarket: VetContext["findMarket"];
  budget: ReturnType<typeof createBudget>;
  /** Unix seconds. */
  now?: () => number;
  fetchFn?: typeof fetch;
};

const MAX_BODY = 64 * 1024;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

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
  let pinned: Address | null = null;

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
    if (typeof address !== "string" || (c.payer && address !== c.payer) || (pinned && address !== pinned)) {
      throw new RpcError(-32000, "Kora reported a payer other than the pinned one.", 502);
    }
    pinned = address;
    return { signer_address: address, payment_address: result.payment_address };
  }

  async function signTransaction(params: unknown) {
    if (!record(params) || typeof params.transaction !== "string") throw new RpcError(-32602, "transaction is required");
    const pin = pinned ?? (await payer()).signer_address;
    if (params.signer_key !== pin) throw new RpcError(-32602, "signer_key must be the payer returned by getPayerSigner");
    const vetted = await vetTransaction(params.transaction, {
      payer: pin, collateralMint: c.collateralMint, maxComputeUnits: c.maxComputeUnits, allowMemo: c.allowMemo, findMarket: c.findMarket, now: c.now?.(),
    });
    if (!vetted.ok) throw new RpcError(-32003, `Not sponsored: ${vetted.reason}`);
    const reservation = c.budget.reserve(vetted.trader, vetted.maxLamports);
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

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const allowed = origin !== undefined && c.allowedOrigins.includes(origin);
    const base = { "cache-control": "no-store", ...(allowed ? { "access-control-allow-origin": origin, vary: "Origin" } : {}) };
    const send = (status: number, body?: unknown, extra: Record<string, string> = {}) =>
      void res.writeHead(status, { ...base, ...extra, ...(body === undefined ? {} : { "content-type": "application/json" }) }).end(body === undefined ? undefined : JSON.stringify(body));
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/health") return send(200, { ok: true });
    if (origin !== undefined && !allowed) return send(403, { error: "origin not allowed" });
    if (req.method === "OPTIONS") return send(204, undefined, { "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "600" });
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
      if (message.method === "getPayerSigner") return send(200, { jsonrpc: "2.0", id, result: await payer() });
      if (message.method === "signTransaction") return send(200, { jsonrpc: "2.0", id, result: await signTransaction(message.params) });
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
