/**
 * Smoke against a real Kora v2.0.5 (see README, "Local smoke"). Skipped unless KORA_SMOKE_URL is set.
 *   KORA_SMOKE_URL        Kora started with config/kora.toml
 *   KORA_SMOKE_MEMO_URL   Kora started with the same file plus the Memo program in allowed_programs
 *   KORA_SMOKE_API_KEY    the API key both were started with
 *   KORA_SMOKE_RPC        the Surfpool (or Devnet) RPC both Koras use
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  AccountRole, type Address, appendTransactionMessageInstructions, compileTransaction, createSolanaRpc, createTransactionMessage,
  generateKeyPairSigner, getBase64EncodedWireTransaction, getTransactionDecoder, partiallySignTransaction, pipe,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash, verifySignature, getPublicKeyFromAddress,
} from "@solana/kit";
import { afterAll, describe, expect, it } from "vitest";
import { createBudget } from "../src/budget.ts";
import { startGateway } from "../src/gateway.ts";
import { MEMO_PROGRAM, PRIVY_CHECK_MEMO } from "../src/vet.ts";
import { createAtaIdempotentIx, setComputeUnitLimitIx, STREAM_TRADE_COMPUTE_UNITS } from "@flashstep/predict-client";
import { createPrivyVerifier } from "../src/privy.ts";
import { DEMO_MINT, port, world } from "./helpers.ts";
import { APP_ID, mintIdentityToken, privyKeys } from "./privy-token.ts";

const url = process.env.KORA_SMOKE_URL;
const memoUrl = process.env.KORA_SMOKE_MEMO_URL;
const apiKey = process.env.KORA_SMOKE_API_KEY;
const rpc = createSolanaRpc(process.env.KORA_SMOKE_RPC ?? "http://127.0.0.1:8899");
void port;

const servers: Server[] = [];
afterAll(() => Promise.all(servers.map(s => new Promise(r => s.close(r)))));

const keys = privyKeys();

async function gateway(koraUrl: string, allowMemo: boolean, w: Awaited<ReturnType<typeof world>>) {
  const direct = await fetch(koraUrl, { method: "POST", headers: { "content-type": "application/json", "x-api-key": apiKey ?? "" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getPayerSigner", params: [] }) });
  const payer = ((await direct.json()) as any).result.signer_address as Address;
  const server = await startGateway({
    port: 0, koraUrl, koraApiKey: apiKey, payer, allowedOrigins: ["https://game.example"], collateralMint: DEMO_MINT, maxComputeUnits: STREAM_TRADE_COMPUTE_UNITS, allowMemo,
    findMarket: async () => null, budget: createBudget({ perWalletTxs: 5, demoTxs: 50, demoLamports: 10n ** 9n, perWalletAtas: 9, windowSecs: 3600 }),
    authenticate: createPrivyVerifier({ appId: APP_ID, verificationKey: keys.pem }), accountExists: async () => false,
  });
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The gateway wants the Trader's Privy token. Kora itself ignores the extra header.
  const authorization = `Bearer ${mintIdentityToken(keys.privateKey, [w.trader.address])}`;
  const call = async (target: string, method: string, params: unknown) =>
    (await (await fetch(target, { method: "POST", headers: { "content-type": "application/json", "x-api-key": apiKey ?? "", origin: "https://game.example", authorization }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()) as any;
  return { base, call };
}

async function transaction(payer: Address, trader: Awaited<ReturnType<typeof generateKeyPairSigner>>, ixs: Parameters<typeof appendTransactionMessageInstructions>[0]) {
  const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const tx = compileTransaction(pipe(
    createTransactionMessage({ version: 0 }),
    m => setTransactionMessageFeePayer(payer, m),
    m => setTransactionMessageLifetimeUsingBlockhash(value, m),
    m => appendTransactionMessageInstructions(ixs, m),
  ));
  // The Trader signs only when the transaction names them a signer. Kora is asked not to verify signatures here.
  return getBase64EncodedWireTransaction(trader.address in tx.signatures ? await partiallySignTransaction([trader.keyPair], tx) : tx);
}

describe.skipIf(!url || !memoUrl)("against a real Kora", () => {
  it("discovers the payer through the gateway", async () => {
    const w = await world();
    const g = await gateway(url!, false, w);
    const direct = await g.call(url!, "getPayerSigner", []);
    const viaGateway = await g.call(g.base, "getPayerSigner", []);
    expect(viaGateway.result.signer_address).toBe(direct.result.signer_address);
  });

  it("refuses a disallowed transaction at the gateway, before Kora is asked to sign", async () => {
    const w = await world();
    const g = await gateway(url!, false, w);
    const payer = (await g.call(g.base, "getPayerSigner", [])).result.signer_address as Address;
    const wire = await transaction(payer, w.trader, [setComputeUnitLimitIx(200_000), await createAtaIdempotentIx(payer, w.trader.address, DEMO_MINT)]);
    // Kora's own policy would accept this transaction (see the next test), so a refusal here is the gateway's.
    const reply = await g.call(g.base, "signTransaction", { transaction: wire, signer_key: payer, sig_verify: false });
    expect(reply.error.message).toMatch(/^Not sponsored: /);
  });

  it("is accepted by the real kora.toml when it is only a compute limit and a Trader token account paid for by the payer", async () => {
    const w = await world();
    const g = await gateway(url!, false, w);
    const payer = (await g.call(g.base, "getPayerSigner", [])).result.signer_address as Address;
    const wire = await transaction(payer, w.trader, [setComputeUnitLimitIx(200_000), await createAtaIdempotentIx(payer, w.trader.address, DEMO_MINT)]);
    const reply = await g.call(url!, "signTransaction", { transaction: wire, signer_key: payer, sig_verify: false });
    expect(reply.error).toBeUndefined();
    const signed = getTransactionDecoder().decode(Buffer.from(reply.result.signed_transaction, "base64"));
    expect(await verifySignature(await getPublicKeyFromAddress(payer), signed.signatures[payer]!, signed.messageBytes)).toBe(true);
  });

  it("is refused by Kora's own policy for a System transfer out of the payer", async () => {
    const w = await world();
    const g = await gateway(url!, false, w);
    const payer = (await g.call(g.base, "getPayerSigner", [])).result.signer_address as Address;
    const data = new Uint8Array(12);
    new DataView(data.buffer).setUint32(0, 2, true);
    new DataView(data.buffer).setBigUint64(4, 1_000n, true);
    const wire = await transaction(payer, w.trader, [{ programAddress: "11111111111111111111111111111111" as Address, accounts: [{ address: payer, role: AccountRole.WRITABLE_SIGNER }, { address: w.trader.address, role: AccountRole.WRITABLE_SIGNER }], data }]);
    const reply = await g.call(url!, "signTransaction", { transaction: wire, signer_key: payer, sig_verify: false });
    expect(reply.error).toBeDefined();
  });

  it("signs the Privy check memo through the gateway only when it is switched on", async () => {
    const w = await world();
    const off = await gateway(memoUrl!, false, w);
    const on = await gateway(memoUrl!, true, w);
    const payer = (await on.call(on.base, "getPayerSigner", [])).result.signer_address as Address;
    const wire = await transaction(payer, w.trader, [{ programAddress: MEMO_PROGRAM, accounts: [{ address: w.trader.address, role: AccountRole.READONLY_SIGNER }], data: new TextEncoder().encode(PRIVY_CHECK_MEMO) }]);
    const params = { transaction: wire, signer_key: payer, sig_verify: false };
    expect((await off.call(off.base, "signTransaction", params)).error.message).toMatch(/^Not sponsored: /);
    const reply = await on.call(on.base, "signTransaction", params);
    expect(reply.error).toBeUndefined();
    const signed = getTransactionDecoder().decode(Buffer.from(reply.result.signed_transaction, "base64"));
    expect(Buffer.from(signed.messageBytes).equals(Buffer.from(getTransactionDecoder().decode(Buffer.from(wire, "base64")).messageBytes))).toBe(true);
    expect(await verifySignature(await getPublicKeyFromAddress(payer), signed.signatures[payer]!, signed.messageBytes)).toBe(true);
  });
});
