import {
  type Address, address, createSolanaRpc, getBase64Encoder, getSignatureFromTransaction, getTransactionDecoder,
} from "@solana/kit";
import {
  type ClaimSponsor, coSignSponsoredTransaction, decodeMarket, DEVNET_CHAIN, executeStreamTrade, getStreamFeePayer, isMarketAccount,
  marketPda, noMintPda, PREDICT_PROGRAM, prepareClaim, prepareRedeemPairs, rpcSimulationPort,
  sendThroughTrustedRpc, type StreamSponsor, TOKEN_PROGRAM, tokenAmount, tokenAta, within, yesMintPda,
} from "@flashstep/predict-client";
import { pairsText, type Side, type StreamMarketSource, type StreamSource, usd } from "~/screen-model";

type SignedOrder = { wire: string; signature: ReturnType<typeof getSignatureFromTransaction>; lastValidBlockHeight: bigint };
type Sign = (tx: Uint8Array, chain: string) => Promise<Uint8Array>;
const decode = (wire: string) => Uint8Array.from(getBase64Encoder().encode(wire));
/** A Devnet blockhash lasts about 37 seconds, so a signature that takes longer than this is already useless. */
const SIGN_TIMEOUT_MS = 30_000;
/** Logs each slow step to the console, so a stalled demo trade shows where it stopped. */
async function timed<T>(step: string, work: Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await work;
  } finally {
    console.info(`[demo trade] ${step}: ${Math.round(performance.now() - start)} ms`);
  }
}
const timeout = () => ({ abortSignal: AbortSignal.timeout(5000) });

export async function readPredictHoldings(devnet: string, wallet: string) {
  const owner = address(wallet);
  const rpc = createSolanaRpc(devnet);
  const accounts = await rpc.getTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM }, {
    encoding: "jsonParsed", commitment: "confirmed",
  }).send(timeout());
  const balances = new Map<string, number>();
  for (const entry of accounts.value) {
    if (Array.isArray(entry.account.data) || !("parsed" in entry.account.data)) continue;
    const { info } = entry.account.data.parsed as { info: { mint: string; owner: string; tokenAmount: { amount: string; decimals: number } } };
    if (info.owner !== owner || info.tokenAmount.decimals !== 6 ||
      entry.pubkey !== await tokenAta(owner, address(info.mint))) continue;
    const shares = Number(info.tokenAmount.amount) / 1_000_000;
    if (shares > 0) balances.set(info.mint, shares);
  }
  return balances;
}

export function withPredictHoldings(streams: StreamSource[], holdings: ReadonlyMap<string, number>) {
  return streams.map(stream => ({ ...stream, markets: stream.markets.map(market => {
    if (!market.outcomeMints) return market;
    const positions = (["YES", "NO"] as const).flatMap(side => {
      const shares = holdings.get(market.outcomeMints![side]);
      return shares ? [{ side, shares, cost: null }] : [];
    });
    return { ...market, positions };
  }) }));
}

export function livePredict(devnet: string, trusted: string, kora: ClaimSponsor, collateralMint: Address) {
  const rpc = createSolanaRpc(devnet);
  const chain = rpcSimulationPort(devnet);
  const port: typeof chain = { ...chain, simulate: (wire, watch) => timed("simulate", chain.simulate(wire, watch)) };
  const sponsor: StreamSponsor = {
    getFeePayer: () => timed("fee payer", kora.getFeePayer()),
    coSign: (payer, wire) => timed("co-sign", kora.coSign(payer, wire)),
  };
  // The exact signed bytes remain tied to this wallet until the chain confirms or rejects them.
  const pending = new Map<string, SignedOrder>();
  const active = new Set<string>();

  async function deliver(wallet: string, tx: SignedOrder) {
    const status = async () => (await rpc.getSignatureStatuses([tx.signature], { searchTransactionHistory: true }).send(timeout())).value[0];
    const confirmed = (s: Awaited<ReturnType<typeof status>>) => {
      if (s?.confirmationStatus !== "confirmed" && s?.confirmationStatus !== "finalized") return false;
      pending.delete(wallet);
      if (s.err) throw new Error("The demo transaction failed on-chain.");
      return true;
    };
    if (confirmed(await status())) return tx.signature;
    if (await rpc.getBlockHeight({ commitment: "finalized" }).send(timeout()) > tx.lastValidBlockHeight) {
      throw new Error(`Could not confirm transaction ${tx.signature} before expiry. Check its status before placing another order.`);
    }
    await sendThroughTrustedRpc(trusted, [trusted], tx.wire).catch(() => {});
    for (let i = 0; i < 12; i++) {
      if (confirmed(await status())) return tx.signature;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error("The demo transaction is awaiting confirmation. Try again to check the same transaction.");
  }

  return async (a: {
    source: StreamMarketSource; wallet: string; sign: Sign;
    type: "buy" | "sell" | "claim-market" | "redeem-pairs"; side: Side; amount: number; tolerancePct: number;
    /** Told each step in the Trader's words, to show while the trade runs. */
    onStep?: (text: string) => void;
  }) => {
    if (active.has(a.wallet)) throw new Error("Your previous demo action is still running.");
    active.add(a.wallet);
    const step = (text: string) => a.onStep?.(text);
    const sign: Sign = async (tx, network) => {
      step("Signing…");
      const signed = await timed("wallet signature", within(SIGN_TIMEOUT_MS, "Your wallet took too long to sign. Nothing was sent. Try again.", a.sign(tx, network)));
      step("Confirming on Devnet…");
      return signed;
    };
    try {
      const previous = pending.get(a.wallet);
      if (previous) {
        step("Checking your last trade…");
        await deliver(a.wallet, previous);
        return "Previous demo transaction confirmed.";
      }
      step(a.type === "claim-market" ? "Checking your claim…" : a.type === "redeem-pairs" ? "Checking your pairs…" : "Checking the price…");
      const market = address(a.source.id);
      const wallet = address(a.wallet);
      const { value } = await rpc.getAccountInfo(market, { encoding: "base64", commitment: "confirmed" }).send(timeout());
      const bytes = value && decode(value.data[0]);
      if (!value || !bytes || value.owner !== PREDICT_PROGRAM || !isMarketAccount(bytes)) throw new Error("This Predict market is unavailable.");
      const account = decodeMarket(bytes);
      if (market !== await marketPda(account.marketId) || account.collateralMint !== collateralMint ||
        account.authority !== a.source.resolver || account.endTs !== a.source.closesAt ||
        account.yesMint !== await yesMintPda(market) || account.noMint !== await noMintPda(market)) {
        throw new Error("This market does not match its demo listing.");
      }
      const getBlockhash = async () => (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(timeout())).value;
      const send = async (_url: string, wire: string, lastValidBlockHeight: bigint) => {
        const signature = getSignatureFromTransaction(getTransactionDecoder().decode(decode(wire)));
        const tx = { wire, signature, lastValidBlockHeight };
        pending.set(wallet, tx);
        return deliver(wallet, tx);
      };
      /** What `prepare` simulated, signed by the Trader, co-signed by the sponsor and confirmed. */
      const sponsorAndSend = async <T extends { unsignedWire: string }>(prepare: (request: Parameters<typeof prepareRedeemPairs>[1]) => Promise<T>) => {
        const payer = await getStreamFeePayer(sponsor, wallet);
        const blockhash = await getBlockhash();
        const prepared = await prepare({ signer: wallet, feePayer: payer, market, collateralMint, blockhash });
        const wire = await coSignSponsoredTransaction({ unsignedWire: prepared.unsignedWire, trader: wallet, payer, sign, sponsor });
        await send(trusted, wire, blockhash.lastValidBlockHeight);
        return prepared;
      };
      if (a.type === "claim-market") {
        if (!account.resolved || (account.winningSide !== 1 && account.winningSide !== 2)) throw new Error("This demo market has not settled.");
        if (a.source.outcome === "split" && !a.source.report?.topUp) throw new Error("The Crank is still taking the Split snapshot.");
        const winner = account.winningSide === 1 ? account.yesMint : account.noMint;
        if (tokenAmount(await port.getAccountData(await tokenAta(wallet, winner))) <= 0n) throw new Error("You have no winning shares to claim here.");
        const terms = await timed("claim terms", kora.getClaimTerms(wallet, market)); // before the blockhash, which ages
        const { amount } = await sponsorAndSend(request => prepareClaim(port, { ...request, terms }));
        return `Demo claim confirmed: ${usd(Number(amount) / 1_000_000)}.`;
      }
      if (a.type === "redeem-pairs") {
        if (account.resolved) throw new Error("This demo market has settled. Claim instead.");
        if (Date.now() / 1000 < account.endTs) throw new Error("This demo market is still trading. Pairs can be redeemed after it ends.");
        const { amount } = await sponsorAndSend(request => prepareRedeemPairs(port, request));
        return `Demo redemption confirmed: ${pairsText(Number(amount) / 1_000_000)}.`;
      }
      const now = Math.floor(Date.now() / 1000);
      if (account.resolved || account.lZero === 0n || now < a.source.opensAt || now >= account.endTs || a.source.waitingForOpen) {
        throw new Error("This demo market is outside its trading window.");
      }
      const buying = a.type === "buy";
      const sideMint = a.side === "YES" ? account.yesMint : account.noMint;
      const input = a.amount * 1_000_000;
      if (buying && (!Number.isFinite(input) || !Number.isSafeInteger(Math.round(input)) || input < 1_000_000 || input > 200_000_000)) {
        throw new Error("Enter an amount from 1 to 200 Demo USDC.");
      }
      const amountIn = buying ? BigInt(Math.round(input)) : tokenAmount(await port.getAccountData(await tokenAta(wallet, sideMint)));
      if (!amountIn) throw new Error("You do not hold this side.");
      const direction = a.side === "YES" ? (buying ? "UsdcToYes" : "YesToUsdc") : (buying ? "UsdcToNo" : "NoToUsdc");
      await executeStreamTrade({
        port, sponsor,
        wallet: { account: { address: wallet, chains: [DEVNET_CHAIN] }, signTransaction: ({ transaction, chain }) => sign(transaction, chain) },
        market, creator: account.authority, collateralMint, direction, amountIn,
        toleranceBps: Math.round(a.tolerancePct * 100), blockhash: getBlockhash, rpcUrl: trusted, trustedRpcs: [trusted], send,
      });
      return buying ? "Demo buy confirmed." : "Demo sell confirmed.";
    } finally {
      active.delete(a.wallet);
    }
  };
}
