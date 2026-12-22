/** The Stream trade, whole: simulate, sign through Wallet Standard for devnet, send through the trusted RPC. */
import type { Address } from "@solana/kit";
import type { SwapDirection } from "./instructions.ts";
import { sendThroughTrustedRpc } from "./rpc.ts";
import { coSignSponsoredTransaction, getStreamFeePayer, type StreamSponsor } from "./sponsor.ts";
import { type Blockhash, prepareTrade, type SimulationPort } from "./trade.ts";
import { assertTrustedRpc, walletSupportsDevnet } from "./wallet.ts";

export class NoDevnetWallet extends Error {
  constructor() {
    super("Your wallet doesn't support the demo network");
    this.name = "NoDevnetWallet";
  }
}

/** The slice of a Wallet Standard wallet account the trade needs: its address and chains, and `solana:signTransaction` bound to it. */
export type TradeWallet = {
  account: { address: Address; chains: readonly string[] };
  signTransaction(input: { chain: string; transaction: Uint8Array }): Promise<Uint8Array>;
};

export async function executeStreamTrade(a: {
  port: SimulationPort;
  wallet: TradeWallet;
  sponsor: StreamSponsor;
  market: Address;
  creator: Address;
  collateralMint: Address;
  direction: SwapDirection;
  amountIn: bigint;
  toleranceBps?: number;
  blockhash: Blockhash | (() => Promise<Blockhash>);
  rpcUrl: string;
  trustedRpcs: readonly string[];
  send?: (url: string, signedWire: string, lastValidBlockHeight: bigint) => Promise<string>;
}): Promise<{ signature: string; simulatedOutput: bigint; minOutput: bigint; lastValidBlockHeight: bigint }> {
  if (!walletSupportsDevnet(a.wallet.account)) throw new NoDevnetWallet();
  assertTrustedRpc(a.rpcUrl, a.trustedRpcs);
  const trader = a.wallet.account.address;
  const payer = await getStreamFeePayer(a.sponsor, trader);
  const t = await prepareTrade(a.port, { ...a, signer: { address: trader }, feePayer: payer });
  const wire = await coSignSponsoredTransaction({
    unsignedWire: t.unsignedWire, trader, payer, sponsor: a.sponsor,
    sign: (transaction, chain) => a.wallet.signTransaction({ chain, transaction }),
  });
  const signature = await (a.send ?? ((url, w) => sendThroughTrustedRpc(url, a.trustedRpcs, w)))(a.rpcUrl, wire, t.lastValidBlockHeight);
  return { signature, simulatedOutput: t.simulatedOutput, minOutput: t.minOutput, lastValidBlockHeight: t.lastValidBlockHeight };
}
