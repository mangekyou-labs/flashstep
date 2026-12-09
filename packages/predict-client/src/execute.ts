/** The Stream trade, whole: simulate, sign through Wallet Standard for devnet, send through the trusted RPC. */
import { getBase64Decoder, getBase64Encoder, type Address } from "@solana/kit";
import type { SwapDirection } from "./instructions.ts";
import { sendThroughTrustedRpc } from "./rpc.ts";
import { prepareTrade, type SimulationPort } from "./trade.ts";
import { assertTrustedRpc, DEVNET_CHAIN, walletSupportsDevnet } from "./wallet.ts";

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
  market: Address;
  creator: Address;
  collateralMint: Address;
  direction: SwapDirection;
  amountIn: bigint;
  toleranceBps?: number;
  blockhash: { blockhash: string; lastValidBlockHeight: bigint };
  rpcUrl: string;
  trustedRpcs: readonly string[];
  send?: (url: string, signedWire: string) => Promise<string>;
}): Promise<{ signature: string; simulatedOutput: bigint; minOutput: bigint }> {
  if (!walletSupportsDevnet(a.wallet.account)) throw new NoDevnetWallet();
  assertTrustedRpc(a.rpcUrl, a.trustedRpcs);
  const t = await prepareTrade(a.port, { ...a, signer: { address: a.wallet.account.address } });
  const signed = await a.wallet.signTransaction({ chain: DEVNET_CHAIN, transaction: Uint8Array.from(getBase64Encoder().encode(t.unsignedWire)) });
  const wire = getBase64Decoder().decode(signed);
  const signature = await (a.send ?? ((url, w) => sendThroughTrustedRpc(url, a.trustedRpcs, w)))(a.rpcUrl, wire);
  return { signature, simulatedOutput: t.simulatedOutput, minOutput: t.minOutput };
}
