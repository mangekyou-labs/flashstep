/**
 * Smoke against a real Kora v3.1.0 (see README, "Local smoke"). Skipped unless KORA_SMOKE_URL is set.
 *   KORA_SMOKE_URL        Kora started with config/kora.toml
 *   KORA_SMOKE_MEMO_URL   Kora started with the same file plus the Memo program in allowed_programs
 *   KORA_SMOKE_API_KEY    the API key both were started with
 *   KORA_SMOKE_RPC        the Surfpool RPC both Koras use, a fork of Devnet. The last test sets balances and moves its clock.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import {
  AccountRole, type Address, appendTransactionMessageInstructions, compileTransaction, createSolanaRpc, createTransactionMessage,
  generateKeyPairSigner, getAddressEncoder, getBase64EncodedWireTransaction, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, pipe,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash, verifySignature, getPublicKeyFromAddress,
} from "@solana/kit";
import { afterAll, describe, expect, it } from "vitest";
import { createBudget } from "../src/budget.ts";
import { gatewayChain } from "../src/chain.ts";
import { claimTermsReader } from "../src/claim-terms.ts";
import { streamMarketCatalog } from "../src/catalog.ts";
import { type GatewayConfig, startGateway } from "../src/gateway.ts";
import { MEMO_PROGRAM, PRIVY_CHECK_MEMO } from "../src/vet.ts";
import {
  coSignSponsoredTransaction, createAtaIdempotentIx, decodeMarket, depositLiquidityIx, DEVNET_CHAIN, executeStreamTrade, initializeMarketIx, koraStreamSponsor,
  marketPda, noMintPda, prepareClaim, prepareRedeemPairs, PROTOCOL_DAO, redeemPairIx, resolveMarketIx, rpcSimulationPort, setComputeUnitLimitIx,
  STREAM_TRADE_COMPUTE_UNITS, TOKEN_PROGRAM, tokenAmount, tokenAta, yesMintPda,
} from "@flashstep/predict-client";
import { rpcChain } from "../../crank-service/src/chain.ts";
import { rpcSender } from "../../crank-service/src/keeper-send.ts";
import { createPrivyVerifier } from "../src/privy.ts";
import { DEMO_MINT, port, world } from "./helpers.ts";
import { APP_ID, mintIdentityToken, privyKeys } from "./privy-token.ts";

const url = process.env.KORA_SMOKE_URL;
const memoUrl = process.env.KORA_SMOKE_MEMO_URL;
const apiKey = process.env.KORA_SMOKE_API_KEY;
const rpcUrl = process.env.KORA_SMOKE_RPC ?? "http://127.0.0.1:8899";
const rpc = createSolanaRpc(rpcUrl);
void port;

const servers: Server[] = [];
afterAll(() => Promise.all(servers.map(s => new Promise(r => s.close(r)))));

const keys = privyKeys();

async function gateway(koraUrl: string, allowMemo: boolean, w: Pick<Awaited<ReturnType<typeof world>>, "trader">, live: Partial<GatewayConfig> = {}) {
  const direct = await fetch(koraUrl, { method: "POST", headers: { "content-type": "application/json", "x-api-key": apiKey ?? "" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getPayerSigner", params: [] }) });
  const payer = ((await direct.json()) as any).result.signer_address as Address;
  const server = await startGateway({
    port: 0, koraUrl, koraApiKey: apiKey, payer, allowedOrigins: ["https://game.example"], collateralMint: DEMO_MINT, maxComputeUnits: STREAM_TRADE_COMPUTE_UNITS, allowMemo,
    findMarket: async () => null, budget: createBudget({ perWalletTxs: 5, demoTxs: 50, demoLamports: 10n ** 9n, perWalletAtas: 9, windowSecs: 3600 }),
    authenticate: createPrivyVerifier({ appId: APP_ID, verificationKey: keys.pem }), accountExists: async () => false,
    tokenBalance: async () => 0n, now: () => Date.now() / 1000,
    claimTerms: claimTermsReader({ payer, chain: gatewayChain(rpcUrl), now: () => Date.now() / 1000 }), ...live,
  });
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The gateway wants the Trader's Privy token. Kora itself ignores the extra header.
  const authorization = `Bearer ${mintIdentityToken(keys.privateKey, [w.trader.address])}`;
  const call = async (target: string, method: string, params: unknown) =>
    (await (await fetch(target, { method: "POST", headers: { "content-type": "application/json", "x-api-key": apiKey ?? "", origin: "https://game.example", authorization }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()) as any;
  /** The browser's own sponsor client, sending the headers a browser would. */
  const sponsor = koraStreamSponsor(base, (u, init) => fetch(u, { ...init, headers: { ...init?.headers as Record<string, string>, origin: "https://game.example" } }), async () => mintIdentityToken(keys.privateKey, [w.trader.address]));
  return { base, call, payer, sponsor };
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

  it("sponsors buys, then a pair redemption and a claim days after the end, for a zero-SOL Trader on the real Predict program", async () => {
    const chain = rpcChain(rpcUrl);
    const surfpool = async (method: string, params: unknown[]) => {
      const reply = await (await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json() as { result?: any; error?: unknown };
      if (reply.error) throw new Error(`${method}: ${JSON.stringify(reply.error)}`);
      return reply.result;
    };
    const travelTo = (unix: number) => surfpool("surfnet_timeTravel", [{ absoluteTimestamp: unix * 1000 }]);
    const fund = async (owner: Address, amount: bigint) => {
      const data = new Uint8Array(165);
      data.set(getAddressEncoder().encode(DEMO_MINT), 0);
      data.set(getAddressEncoder().encode(owner), 32);
      new DataView(data.buffer).setBigUint64(64, amount, true);
      data[108] = 1;
      await surfpool("surfnet_setAccount", [await tokenAta(owner, DEMO_MINT), { lamports: 2_039_280, owner: TOKEN_PROGRAM, data: Buffer.from(data).toString("hex") }]);
    };
    const balance = async (owner: Address, mint: Address) => tokenAmount(await chain.getAccountData(await tokenAta(owner, mint)));

    // The Crank's part: a seeded market, listed in a jobs file.
    const [authority, trader] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
    await surfpool("surfnet_setAccount", [authority.address, { lamports: 10_000_000_000, owner: "11111111111111111111111111111111", data: "" }]);
    await fund(authority.address, 1_000_000_000n);
    await fund(trader.address, 100_000_000n);
    const crank = rpcSender(rpcUrl, authority);
    const marketId = BigInt(Date.now()) * 1_000n;
    const market = await marketPda(marketId);
    const endTs = await chain.getClockUnix() + 600;
    await crank([
      await createAtaIdempotentIx(authority.address, PROTOCOL_DAO, DEMO_MINT),
      await initializeMarketIx({ authority: authority.address, marketId, endTs, name: "Rehearsal: $TEST Up in 5 min", initialPriceBps: 5000, collateralMint: DEMO_MINT }),
    ]);
    await crank([setComputeUnitLimitIx(1_400_000), await depositLiquidityIx({ signer: authority.address, market, amount: 50_000_000n, collateralMint: DEMO_MINT })]);
    const dir = await mkdtemp(join(tmpdir(), "kora-smoke-"));
    const jobsFile = join(dir, "jobs.json");
    await writeFile(jobsFile, JSON.stringify([{ job: { kind: "updown", marketId: String(marketId) }, endPinnedAt: endTs + 30 }]));

    let now = await chain.getClockUnix();
    const account = async (a: Address) => {
      const { value } = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send();
      return value ? { owner: value.owner, data: new Uint8Array(Buffer.from(value.data[0], "base64")) } : null;
    };
    const g = await gateway(url!, false, { trader }, {
      findMarket: streamMarketCatalog({ jobsFile, collateralMint: DEMO_MINT, authorities: [authority.address], chain: { getAccount: account } }),
      accountExists: async a => (await account(a)) !== null,
      tokenBalance: async a => tokenAmount((await account(a))?.data ?? null),
      now: () => now,
    });
    const sign = async (transaction: Uint8Array) => Uint8Array.from(getTransactionEncoder().encode(await partiallySignTransaction([trader.keyPair], getTransactionDecoder().decode(transaction))));
    const land = async (wire: string) => {
      // Plain JSON-RPC, because Surfpool's error replies are not the shape Kit expects.
      const signature = await surfpool("sendTransaction", [wire, { encoding: "base64" }]);
      for (let i = 0; i < 100; i++) {
        const status = (await rpc.getSignatureStatuses([signature]).send()).value[0];
        if (status?.err) throw new Error("the transaction failed on chain");
        if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return signature;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error("the transaction did not land");
    };
    const port = rpcSimulationPort(rpcUrl);
    for (const [direction, amountIn] of [["UsdcToYes", 6_000_000n], ["UsdcToNo", 5_000_000n]] as const) {
      await executeStreamTrade({
        port, sponsor: g.sponsor, market, creator: authority.address, collateralMint: DEMO_MINT, direction, amountIn, blockhash: chain.getLatestBlockhash,
        wallet: { account: { address: trader.address, chains: [DEVNET_CHAIN] }, signTransaction: ({ transaction }) => sign(transaction) },
        rpcUrl, trustedRpcs: [rpcUrl], send: (_url, wire) => land(wire),
      });
    }
    const [yesMint, noMint] = await Promise.all([yesMintPda(market), noMintPda(market)]);
    const [yes, no, cash] = await Promise.all([yesMint, noMint, DEMO_MINT].map(mint => balance(trader.address, mint)));
    const pairs = yes < no ? yes : no;
    expect(pairs).toBeGreaterThan(0n);

    // Nobody reports a result, and the Trader comes back three days later.
    await travelTo(endTs + 3 * 86_400);
    now = await chain.getClockUnix();
    expect(now).toBeGreaterThan(endTs + 2 * 86_400);
    const request = async () => ({ signer: trader.address, feePayer: g.payer, market, collateralMint: DEMO_MINT, blockhash: await chain.getLatestBlockhash() });
    const sponsored = async (unsignedWire: string) => land(await coSignSponsoredTransaction({ unsignedWire, trader: trader.address, payer: g.payer, sign, sponsor: g.sponsor }));

    const mints = [yesMint, noMint, DEMO_MINT];
    const greedy = await transaction(g.payer, trader, [
      setComputeUnitLimitIx(STREAM_TRADE_COMPUTE_UNITS), ...await Promise.all(mints.map(mint => createAtaIdempotentIx(g.payer, trader.address, mint))),
      await redeemPairIx({ signer: trader.address, market, collateralMint: DEMO_MINT, amount: pairs + 1n }),
    ]);
    expect((await g.call(g.base, "signTransaction", { transaction: greedy, signer_key: g.payer, sig_verify: false })).error.message).toContain("more pairs than the Trader holds");

    const { unsignedWire, amount } = await prepareRedeemPairs(port, await request());
    expect(amount).toBe(pairs);
    await sponsored(unsignedWire);
    expect(await Promise.all(mints.map(mint => balance(trader.address, mint)))).toEqual([yes - pairs, no - pairs, cash + pairs]);
    expect((await rpc.getBalance(trader.address).send()).value).toBe(0n);

    // The market is settled at last, and what was left over is claimed.
    await crank([await resolveMarketIx({ signer: authority.address, market, side: yes > no ? "Yes" : "No" })]);
    expect(decodeMarket((await chain.getAccountData(market))!).resolved).toBe(true);
    const outcomeRent = (await Promise.all([yesMint, noMint].map(async mint => (await rpc.getBalance(await tokenAta(trader.address, mint)).send()).value))).reduce((sum, rent) => sum + rent, 0n);
    const terms = await g.sponsor.getClaimTerms(trader.address, market);
    expect(terms).toEqual({ missing: [], refundLamports: outcomeRent });
    const sponsorBefore = (await rpc.getBalance(g.payer).send()).value;
    const claim = await prepareClaim(port, { ...await request(), terms });
    expect(claim.amount).toBe(yes > no ? yes - no : no - yes);
    await sponsored(claim.unsignedWire);
    expect((await rpc.getBalance(trader.address).send()).value).toBe(0n); // the rent went back to the sponsor
    expect((await rpc.getBalance(g.payer).send()).value).toBe(sponsorBefore + outcomeRent - 10_000n);
    expect(await balance(trader.address, DEMO_MINT)).toBe(cash + pairs + (yes > no ? yes - no : no - yes));
    await rm(dir, { recursive: true, force: true });
  });
});
