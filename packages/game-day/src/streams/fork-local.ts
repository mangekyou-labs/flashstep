/** Loopback validator runtime. The disposable sponsor substitutes for the hosted Kora service. */
import { buildForkTradeTransaction, FORK_PROGRAM, forkPdas, minOutput, tokenAta, type ForkTradeParams } from "@flashstep/predict-client";
import { address, createKeyPairSignerFromPrivateKeyBytes, createSolanaRpc, getAddressDecoder, getBase64EncodedWireTransaction, getTransactionDecoder, partiallySignTransaction, type Address } from "@solana/kit";
import { setTimeout as wait } from "node:timers/promises";
import { STREAM_MIN_USD } from "~/screen-model/derive";
import type { Side, Snapshot } from "~/screen-model";
import { readLocalVault } from "./fork-local-vault";
import { decodeStreamMarket } from "./live";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const PUBLIC_GENESIS = new Set(["5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z"]);
const FEE = 10_000n; // $0.01 of local test collateral
const abort = () => ({ abortSignal: AbortSignal.timeout(8_000) });
const dollars = (amount: bigint) => Number(amount) / 1_000_000;
const keys = getAddressDecoder();

export type ForkLocalOrder = { type: "buy" | "sell" | "claim"; id: string; side: Side; amount: number; slippagePct: number };

function seed(value: string | undefined) {
  if (!/^[a-f0-9]{64}$/i.test(value ?? "")) throw new Error("Configure both disposable local signing seeds.");
  return createKeyPairSignerFromPrivateKeyBytes(Buffer.from(value!, "hex"));
}

function balance(data: Uint8Array | null) {
  return data ? new DataView(data.buffer, data.byteOffset).getBigUint64(64, true) : 0n;
}

async function localMarket(env: NodeJS.ProcessEnv) {
  const url = new URL(env.FORK_LOCAL_RPC ?? "http://127.0.0.1:8899");
  if (url.origin !== `http://127.0.0.1:${url.port}` || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("The fork RPC must be a loopback validator.");
  }
  const rpc = createSolanaRpc(url.href);
  const genesis = await rpc.getGenesisHash().send(abort());
  if (genesis !== env.FORK_LOCAL_GENESIS || [...PUBLIC_GENESIS].some(prefix => genesis.startsWith(prefix))) {
    throw new Error("The validator does not match the local genesis hash.");
  }
  const collateralMint = address(env.FORK_LOCAL_COLLATERAL ?? "");
  if (!/^\d{1,20}$/.test(env.FORK_LOCAL_MARKET_ID ?? "")) throw new Error("Configure a local market ID.");
  const marketId = BigInt(env.FORK_LOCAL_MARKET_ID!);
  const [trader, sponsor, marketKey] = await Promise.all([seed(env.FORK_LOCAL_TRADER_SEED), seed(env.FORK_LOCAL_SPONSOR_SEED), forkPdas.market(marketId)]);
  if (trader.address === sponsor.address) throw new Error("Use separate Trader and sponsor keys.");
  const { value } = await rpc.getAccountInfo(marketKey, { encoding: "base64", commitment: "confirmed" }).send(abort());
  const now = Math.floor(Date.now() / 1000);
  const decoded = value?.owner === FORK_PROGRAM ? decodeStreamMarket({ pubkey: marketKey, kind: "market", slot: 0, data: value.data[0] }, now) : undefined;
  if (!decoded?.fork || decoded.market.marketId !== marketId || decoded.market.collateralMint !== collateralMint) {
    throw new Error("The local fork market and test collateral do not match the configuration.");
  }
  const { market, source } = decoded;
  const [usdcKey, yesKey, noKey, sponsorUsdcKey] = await Promise.all([
    tokenAta(trader.address, collateralMint), tokenAta(trader.address, market.yesMint), tokenAta(trader.address, market.noMint), tokenAta(sponsor.address, collateralMint),
  ]);
  const { value: accounts } = await rpc.getMultipleAccounts([usdcKey, yesKey, noKey, sponsorUsdcKey, collateralMint], { encoding: "base64", commitment: "confirmed" }).send(abort());
  const [usdcAccount, yesAccount, noAccount, sponsorUsdc, mintAccount] = accounts;
  const mintData = mintAccount && Buffer.from(mintAccount.data[0], "base64");
  if (mintAccount?.owner !== TOKEN_PROGRAM || mintData?.[44] !== 6 || !usdcAccount || !sponsorUsdc) throw new Error("Fund the local Trader and create the sponsor's test USDC account.");
  function token(account: typeof usdcAccount | null, mint: Address, owner: Address) {
    if (!account) return { amount: 0n, state: "missing" as const };
    const bytes = Buffer.from(account.data[0], "base64");
    if (account.owner !== TOKEN_PROGRAM || bytes.length !== 165 || keys.decode(bytes.subarray(0, 32)) !== mint || keys.decode(bytes.subarray(32, 64)) !== owner) {
      throw new Error("An associated token account has unexpected data.");
    }
    const state = bytes.readUInt32LE(129) === 1 ? { closeAuthority: keys.decode(bytes.subarray(133, 165)) } : "existing" as const;
    return { amount: balance(bytes), state };
  }
  const usdc = token(usdcAccount, collateralMint, trader.address).amount;
  const yes = token(yesAccount, market.yesMint, trader.address);
  const no = token(noAccount, market.noMint, trader.address);
  token(sponsorUsdc, collateralMint, sponsor.address);
  return { rpc, trader, sponsor, marketId, collateralMint, now, source, usdc, yes, no, usdcKey, yesKey, noKey };
}

export async function readLocalFork(env: NodeJS.ProcessEnv): Promise<Snapshot> {
  const market = await localMarket(env);
  const { source, now, usdc, yes, no } = market;
  const liquidityVault = await readLocalVault(market.rpc, market.trader.address, market.collateralMint);
  if (yes.amount > 0n || no.amount > 0n) {
    const side = yes.amount > 0n ? "YES" : "NO";
    source.position = { side, shares: dollars(side === "YES" ? yes.amount : no.amount), cost: 0 };
  }
  return {
    now, region: "full", streamMarketMode: "fork-local", liquidityVault, slate: [], positions: [], follows: [], readings: {}, realized: { real: 0, demo: 0 },
    wallet: { signedIn: true, via: "wallet", ackStream: true, ackGame: false, balancesPending: false, usdc: dollars(usdc), demo: 0, sol: 0, noDevnet: false },
    streams: [{ id: "fork-local", coin: env.FORK_LOCAL_COIN ?? "Local market", streamer: "Local Streamer", platform: "Pump.fun", viewers: 0, markets: [source] }],
  };
}

export async function submitLocalFork(env: NodeJS.ProcessEnv, order: ForkLocalOrder) {
  if (!["buy", "sell", "claim"].includes(order?.type) || !["YES", "NO"].includes(order.side) || ![1, 2, 5].includes(order.slippagePct)) throw new Error("Invalid test order.");
  const { rpc, trader, sponsor, marketId, collateralMint, now, source, usdc, yes, no, usdcKey, yesKey, noKey } = await localMarket(env);
  if (order.id !== source.id) throw new Error("Choose the configured local market.");
  const isYes = order.side === "YES";
  const holding = isYes ? yes.amount : no.amount;
  const buying = order.type === "buy";
  const claiming = order.type === "claim";
  if (claiming ? !source.outcome || (yes.amount === 0n && no.amount === 0n) : source.outcome || now < source.opensAt || now >= source.closesAt) throw new Error("That action is unavailable in the market's current state.");
  if (buying && (!Number.isFinite(order.amount) || order.amount < STREAM_MIN_USD || order.amount > 200)) throw new Error(`Enter a test order between $${STREAM_MIN_USD} and $200.`);
  if (buying && (isYes ? no.amount : yes.amount) > 0n) throw new Error("Sell the current position before buying the other side.");
  const amountIn = buying ? BigInt(Math.round(order.amount * 1_000_000)) : holding;
  if (buying && amountIn + FEE > usdc) throw new Error("The local Trader does not have enough test USDC for the trade and fee.");
  if (order.type === "sell" && holding === 0n) throw new Error("There are no shares to sell.");
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(abort());
  const common = { trader: trader.address, marketId, collateralMint, kora: { feePayer: sponsor.address, paymentWallet: sponsor.address, fee: FEE }, outcomeAccounts: { yes: yes.state, no: no.state }, blockhash };
  const action: ForkTradeParams["action"] = claiming ? { type: "claim" } : {
    type: "swap", amountIn, minOutput: 0n,
    direction: buying ? isYes ? "UsdcToYes" : "UsdcToNo" : isYes ? "YesToUsdc" : "NoToUsdc",
  };
  let wire = await buildForkTradeTransaction({ ...common, action });
  const watched = buying ? isYes ? yesKey : noKey : usdcKey;
  const { value: simulated } = await rpc.simulateTransaction(wire as never, { commitment: "confirmed", encoding: "base64", sigVerify: false, accounts: { addresses: [watched], encoding: "base64" } }).send(abort());
  if (simulated.err) throw new Error("The local validator rejected the order during simulation.");
  if (action.type === "swap") {
    const after = simulated.accounts?.[0];
    const out = balance(after ? Buffer.from(after.data[0], "base64") : null) - (buying ? holding : usdc - FEE);
    if (out <= 0n) throw new Error("The local quote returns no output.");
    wire = await buildForkTradeTransaction({ ...common, action: { ...action, minOutput: minOutput(out, order.slippagePct * 100) } });
  }
  const unsigned = getTransactionDecoder().decode(Buffer.from(wire, "base64"));
  const signed = await partiallySignTransaction([trader.keyPair, sponsor.keyPair], unsigned);
  const signature = await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3n }).send(abort());
  // Keep the submission serialized until confirmation so another tab cannot act on the old position.
  for (let attempt = 0; attempt < 20; attempt++) {
    const { value: [status] } = await rpc.getSignatureStatuses([signature]).send(abort());
    if (status?.err) throw new Error("The local validator rejected the order.");
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return { signature, confirmed: true };
    await wait(300);
  }
  return { signature, confirmed: false };
}
