import {
  type Address, generateKeyPairSigner, getCompiledTransactionMessageDecoder, getAddressEncoder, getBase64EncodedWireTransaction, getBase64Encoder,
  getSignatureFromTransaction, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction,
} from "@solana/kit";
import { DEVNET_MUSDC, FAUCET_DEMO_MINT, koraStreamSponsor, marketPda, noMintPda, PREDICT_PROGRAM, tokenAta, yesMintPda } from "@flashstep/predict-client";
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
  settled = false, loseStatus = false, refuseSponsorship = false, marketMint = DEVNET_MUSDC, stuck,
}: {
  /** The market has ended with no result, and the Trader holds these base units. */
  stuck?: { yes: bigint; no: bigint };
  settled?: boolean; loseStatus?: boolean; refuseSponsorship?: boolean; marketMint?: Address } = {}) {
  const [trader, payer, resolver] = await Promise.all(Array.from({ length: 3 }, () => generateKeyPairSigner()));
  const marketId = 23n;
  const market = await marketPda(marketId);
  const [yes, no] = await Promise.all([yesMintPda(market), noMintPda(market)]);
  const [yesAta, noAta] = await Promise.all([tokenAta(trader.address, yes), tokenAta(trader.address, no)]);
  const now = Math.floor(Date.now() / 1000);
  const end = now + (stuck ? -3 * 86_400 : settled ? -60 : 300);
  const bytes = new Uint8Array(379);
  const view = new DataView(bytes.buffer);
  const addresses = getAddressEncoder();
  bytes.set([219, 190, 213, 55, 0, 227, 198, 154]);
  bytes.set(addresses.encode(resolver.address), 8);
  view.setBigUint64(40, marketId, true);
  bytes.set(addresses.encode(marketMint), 48);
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
    if (method === "getClaimTerms") {
      expect(resource).toBe(kora);
      expect(params).toEqual({ trader: trader.address, market });
      return success({ missing: [], refund_lamports: "1508950" });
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
          : stuck ? { data: tokenData(params[0] === yesAta ? stuck.yes : params[0] === noAta ? stuck.no : 0n) }
          : settled ? { data: tokenData(9_000_000n) } : null));
      case "getLatestBlockhash":
        return success(context({ blockhash, lastValidBlockHeight: 100 }));
      case "simulateTransaction":
        simulated.push(params[0]);
        return success(context({ err: null, logs: [], unitsConsumed: 1, accounts: [{ data: tokenData(settled ? 15_500_000n : 9_000_000n), lamports: 1 }, ...(settled ? [null] : [])] }));
      case "getBalance":
        return success(context(0));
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
    source, wallet: trader.address, type: stuck ? "redeem-pairs" as const : settled ? "claim-market" as const : "buy" as const, side: "YES" as const,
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("live Phase 1 Stream transactions", () => {
  it("claims using the sponsored, simulated message, giving the rent back, and says what the simulation paid", async () => {
    const f = await fixture({ settled: true });
    await expect(livePredict(devnet, trusted, f.sponsor, DEVNET_MUSDC)(f.action)).resolves.toBe("Demo claim confirmed: $6.50.");
    const tx = decode(f.submitted[0]);
    expect(tx.messageBytes).toEqual(decode(f.simulated[0]).messageBytes);
    expect(tx.signatures[f.payer.address]).not.toBeNull();
    expect(tx.signatures[f.trader.address]).not.toBeNull();
    const wire = Buffer.from(f.submitted[0], "base64");
    expect(wire.readBigUInt64LE(wire.length - 9)).toBe(1_508_950n); // the transfer comes last, before the empty lookup table list
  });

  it("redeems the smaller side in pairs, days after the end, showing its steps and what it paid", async () => {
    const f = await fixture({ stuck: { yes: 10_451_584n, no: 10_057_135n } });
    const steps: string[] = [];
    await expect(livePredict(devnet, trusted, f.sponsor, DEVNET_MUSDC)({ ...f.action, onStep: text => steps.push(text) }))
      .resolves.toBe("Demo redemption confirmed: 10.06 pairs for $10.06.");
    expect(steps).toEqual(["Checking your pairs…", "Signing…", "Confirming on Devnet…"]);
    const tx = decode(f.submitted[0]);
    expect(tx.messageBytes).toEqual(decode(f.simulated[0]).messageBytes);
    const wire = Buffer.from(f.submitted[0], "base64");
    expect(wire.readBigUInt64LE(wire.indexOf("9d667dc01f30a572", 0, "hex") + 8)).toBe(10_057_135n);
  });

  it("does not redeem without both sides, before the end, or once there is a result to claim", async () => {
    const oneSided = await fixture({ stuck: { yes: 5n, no: 0n } });
    await expect(livePredict(devnet, trusted, oneSided.sponsor, DEVNET_MUSDC)(oneSided.action)).rejects.toThrow("You need both YES and NO shares");
    for (const [settled, message] of [[false, "still trading"], [true, "Claim instead"]] as const) {
      const f = await fixture({ settled });
      await expect(livePredict(devnet, trusted, f.sponsor, DEVNET_MUSDC)({ ...f.action, type: "redeem-pairs" })).rejects.toThrow(message);
      expect(f.walletRequests).toHaveLength(0);
    }
  });

  it("reports each step in order", async () => {
    const f = await fixture();
    const steps: string[] = [];
    await livePredict(devnet, trusted, f.sponsor, DEVNET_MUSDC)({ ...f.action, onStep: text => steps.push(text) });
    expect(steps).toEqual(["Checking the price…", "Signing…", "Confirming on Devnet…"]);
  });

  it("resends the already sponsored bytes after a lost confirmation response", async () => {
    const f = await fixture({ loseStatus: true });
    const trade = livePredict(devnet, trusted, f.sponsor, DEVNET_MUSDC);
    await expect(trade(f.action)).rejects.toThrow();
    expect(f.submitted).toHaveLength(1);
    await expect(trade(f.action)).resolves.toBe("Previous demo transaction confirmed.");
    expect(f.submitted).toEqual([f.submitted[0], f.submitted[0]]);
    expect(f.walletRequests).toHaveLength(1);
  });

  it("gives up on a wallet that never signs, sends nothing, and lets the Trader try again", async () => {
    const f = await fixture();
    const trade = livePredict(devnet, trusted, f.sponsor, DEVNET_MUSDC);
    let asked = () => {};
    const signing = new Promise<void>(resolve => (asked = resolve));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stalled = trade({ ...f.action, sign: () => (asked(), new Promise<never>(() => {})) });
    const refused = expect(stalled).rejects.toThrow("Your wallet took too long to sign. Nothing was sent. Try again.");
    await signing;
    await vi.advanceTimersByTimeAsync(30_000);
    await refused;
    vi.useRealTimers();
    expect(f.submitted).toHaveLength(0);
    await expect(trade(f.action)).resolves.toBe("Demo buy confirmed.");
  });

  it("shows the sponsorship refusal without sending a transaction to the trusted RPC", async () => {
    const f = await fixture({ refuseSponsorship: true });
    await expect(livePredict(devnet, trusted, f.sponsor, DEVNET_MUSDC)(f.action)).rejects.toThrow(/demo fee sponsor refused/);
    expect(f.submitted).toHaveLength(0);
  });
});

describe("the configured Demo USDC mint", () => {
  const accountsOf = (wire: string) => getCompiledTransactionMessageDecoder().decode(decode(wire).messageBytes).staticAccounts;

  it.each([FAUCET_DEMO_MINT, DEVNET_MUSDC])("buys and claims in %s", async mint => {
    for (const settled of [false, true]) {
      const f = await fixture({ settled, marketMint: mint });
      await livePredict(devnet, trusted, f.sponsor, mint)(f.action);
      expect(accountsOf(f.submitted[0])).toContain(await tokenAta(f.trader.address, mint));
      expect(accountsOf(f.submitted[0])).not.toContain(await tokenAta(f.trader.address, mint === DEVNET_MUSDC ? FAUCET_DEMO_MINT : DEVNET_MUSDC));
    }
  });

  it.each([
    [FAUCET_DEMO_MINT, DEVNET_MUSDC],
    [DEVNET_MUSDC, FAUCET_DEMO_MINT],
  ])("refuses a market whose collateral is not the configured mint (%s configured)", async (configured, onChain) => {
    const f = await fixture({ marketMint: onChain });
    await expect(livePredict(devnet, trusted, f.sponsor, configured)(f.action)).rejects.toThrow(/does not match its demo listing/);
    expect(f.submitted).toHaveLength(0);
  });
});
