import {
  generateKeyPairSigner, getAddressEncoder, getBase64EncodedWireTransaction, getBase64Encoder,
  getSignatureFromTransaction, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction,
} from "@solana/kit";
import { DEVNET_MUSDC, koraStreamSponsor, marketPda, noMintPda, PREDICT_PROGRAM, yesMintPda } from "@flashstep/predict-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sceneSnapshot } from "~/screen-model/fixtures";
import { livePredict } from "./predict-live";

const devnet = "https://devnet.example";
const trusted = "https://swqos.example";
const kora = "https://sponsor.example";
const blockhash = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";

const decode = (wire: string) => getTransactionDecoder().decode(getBase64Encoder().encode(wire));
const tokenData = (amount: bigint) => {
  const bytes = new Uint8Array(165);
  new DataView(bytes.buffer).setBigUint64(64, amount, true);
  return [Buffer.from(bytes).toString("base64"), "base64"];
};

async function fixture({
  settled = false, loseStatus = false, refuseSponsorship = false,
} = {}) {
  const [trader, payer, resolver] = await Promise.all(Array.from({ length: 3 }, () => generateKeyPairSigner()));
  const marketId = 23n;
  const market = await marketPda(marketId);
  const [yes, no] = await Promise.all([yesMintPda(market), noMintPda(market)]);
  const now = Math.floor(Date.now() / 1000);
  const end = now + (settled ? -60 : 300);
  const bytes = new Uint8Array(379);
  const view = new DataView(bytes.buffer);
  const addresses = getAddressEncoder();
  bytes.set([219, 190, 213, 55, 0, 227, 198, 154]);
  bytes.set(addresses.encode(resolver.address), 8);
  view.setBigUint64(40, marketId, true);
  bytes.set(addresses.encode(DEVNET_MUSDC), 48);
  bytes.set(addresses.encode(yes), 80);
  bytes.set(addresses.encode(no), 112);
  view.setBigInt64(184, BigInt(end), true);
  view.setBigUint64(192, 1n, true);
  bytes[312] = settled ? 1 : 0;
  bytes[313] = settled ? 1 : 0;

  const submitted: string[] = [];
  const simulated: string[] = [];
  const walletRequests: Uint8Array[] = [];
  let lostStatus = false;
  const context = (value: unknown) => ({ context: { slot: 1 }, value });
  const fetchFn: typeof fetch = async (resource, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    const success = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
    if (method === "getPayerSigner") {
      expect(resource).toBe(kora);
      return success({ signer_address: payer.address });
    }
    if (method === "signTransaction") {
      expect(resource).toBe(kora);
      expect(params.signer_key).toBe(payer.address);
      if (refuseSponsorship) return Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: "Rent limit exceeded." } });
      const signed = await partiallySignTransaction([payer.keyPair], decode(params.transaction));
      return success({ signed_transaction: getBase64EncodedWireTransaction(signed), signer_pubkey: payer.address });
    }
    if (method === "sendTransaction") {
      expect(resource).toBe(trusted);
      submitted.push(params[0]);
      return success(getSignatureFromTransaction(decode(params[0])));
    }
    expect(resource).toBe(devnet);
    switch (method) {
      case "getAccountInfo":
        return success(context(params[0] === market
          ? { owner: PREDICT_PROGRAM, data: [Buffer.from(bytes).toString("base64"), "base64"] }
          : settled ? { data: tokenData(9_000_000n) } : null));
      case "getLatestBlockhash":
        return success(context({ blockhash, lastValidBlockHeight: 100 }));
      case "simulateTransaction":
        simulated.push(params[0]);
        return success(context({ err: null, logs: [], unitsConsumed: 1, accounts: [{ data: tokenData(9_000_000n) }] }));
      case "getBlockHeight":
        return success(1);
      case "getSignatureStatuses": {
        if (loseStatus && submitted.length === 1 && !lostStatus) {
          lostStatus = true;
          throw new Error("Status connection lost");
        }
        const valid = submitted.length >= (loseStatus ? 2 : 1);
        if (valid) expect(params[0]).toEqual([getSignatureFromTransaction(decode(submitted.at(-1)!))]);
        return success(context([valid ? { slot: 1, confirmationStatus: "confirmed", confirmations: 1, err: null } : null]));
      }
      default:
        throw new Error(`Unexpected ${method}`);
    }
  };
  vi.stubGlobal("fetch", fetchFn);
  const source = {
    ...sceneSnapshot("live").streams[0].markets[0], id: market, resolver: resolver.address, opensAt: now - 90, closesAt: end,
    outcome: settled ? "yes" as const : undefined, waitingForOpen: false,
  };
  const action = {
    source, wallet: trader.address, type: settled ? "claim-market" as const : "buy" as const, side: "YES" as const,
    amount: 5, tolerancePct: 2,
    sign: async (wire: Uint8Array, chain: string) => {
      expect(chain).toBe("solana:devnet");
      walletRequests.push(wire);
      const signed = await partiallySignTransaction([trader.keyPair], getTransactionDecoder().decode(wire));
      return Uint8Array.from(getTransactionEncoder().encode(signed));
    },
  };
  return { action, walletRequests, submitted, simulated, payer, trader, sponsor: koraStreamSponsor(kora, fetchFn) };
}

afterEach(() => vi.unstubAllGlobals());

describe("live Phase 1 Stream transactions", () => {
  it("claims using the sponsored, simulated message and submits the two signatures to the trusted RPC", async () => {
    const f = await fixture({ settled: true });
    await expect(livePredict(devnet, trusted, f.sponsor)(f.action)).resolves.toBe("Demo USDC claim confirmed.");
    const tx = decode(f.submitted[0]);
    expect(tx.messageBytes).toEqual(decode(f.simulated[0]).messageBytes);
    expect(tx.signatures[f.payer.address]).not.toBeNull();
    expect(tx.signatures[f.trader.address]).not.toBeNull();
  });

  it("resends the already sponsored bytes after a lost confirmation response", async () => {
    const f = await fixture({ loseStatus: true });
    const trade = livePredict(devnet, trusted, f.sponsor);
    await expect(trade(f.action)).rejects.toThrow();
    expect(f.submitted).toHaveLength(1);
    await expect(trade(f.action)).resolves.toBe("Previous demo transaction confirmed.");
    expect(f.submitted).toEqual([f.submitted[0], f.submitted[0]]);
    expect(f.walletRequests).toHaveLength(1);
  });

  it("shows the sponsorship refusal without sending a transaction to the trusted RPC", async () => {
    const f = await fixture({ refuseSponsorship: true });
    await expect(livePredict(devnet, trusted, f.sponsor)(f.action)).rejects.toThrow(/demo fee sponsor refused/);
    expect(f.submitted).toHaveLength(0);
  });
});
