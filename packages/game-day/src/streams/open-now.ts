/**
 * "Open now" on the fork path: the Streamer's wallet signs the opening and Kora pays the fee (ticket 23). The Crank
 * planned it (ids, menu, the opening Reading's time); this builds the v0 transaction with `openInstructions`, has the
 * wallet sign it and submits it through the Crank to Kora. The Streamer chooses nothing but the moment.
 */
import { buildOpenTransaction, forkPdas, readingAddress, type OpenMarketParams } from "@flashstep/predict-client";
import type { Address } from "@solana/kit";
import type { ConsoleClient, ForkPlanView } from "./console-client";

export type OpenNowDeps = {
  client: Pick<ConsoleClient, "plans" | "submitOpening">;
  wallet: { address: string; signTransaction(transaction: Uint8Array): Promise<Uint8Array> };
  collateralMint: string;
  readingsProgram: string;
  coin: string;
  getBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: bigint }>;
  now(): number;
  /** Seconds after the opening Reading's pin before it can be finalized. Default 45. */
  settleSecs?: number;
};

export type OpenNowResult = { signature: string } | { waiting: string } | { refused: string };

const LABEL: Record<string, string> = { UpDown5: "higher in 5 minutes?", UpDown15: "higher in 15 minutes?", Pair20Low: "above the -20% line?", Pair20High: "above the +20% line?", Pair50Low: "above the -50% line?", Pair50High: "above the 2x line?" };

export async function openNow(d: OpenNowDeps, streamId: string): Promise<OpenNowResult> {
  const r = await d.client.plans(streamId);
  if (!r.plans?.length) return { refused: "Nothing is waiting to open. Ask for a market first." };
  const ready = r.plans.find(p => d.now() >= p.plan.startPinnedAt + (d.settleSecs ?? 45));
  if (!ready) {
    const at = Math.min(...r.plans.map(p => p.plan.startPinnedAt)) + (d.settleSecs ?? 45);
    return { waiting: `The opening price is still being read. Try again in ${Math.max(1, at - d.now())} seconds.` };
  }
  const { plan, terms, reason } = ready;
  if (!terms) return { refused: reason ?? "This market is not offered right now." };
  const legs = await legsFor(d, plan, terms);
  const t = await buildOpenTransaction({
    legs,
    feePayer: r.feePayer as Address,
    blockhash: await d.getBlockhash(),
    lookupTable: r.lookupTable ? { address: r.lookupTable.address as Address, addresses: r.lookupTable.addresses as Address[] } : undefined,
  });
  const signed = await d.wallet.signTransaction(Uint8Array.from(Buffer.from(t.unsignedWire, "base64")));
  const out = await d.client.submitOpening(d.wallet.address, Buffer.from(signed).toString("base64"));
  return "signature" in out ? { signature: out.signature } : { refused: out.error };
}

async function legsFor(d: OpenNowDeps, plan: ForkPlanView, terms: { marketId: string; thresholdLamports: string; initialPriceBps: number }[]): Promise<OpenMarketParams[]> {
  const reading = await readingAddress(d.readingsProgram as Address, await forkPdas.market(BigInt(plan.legs[0].readingId)), plan.startPinnedAt);
  return plan.legs.map(l => {
    const t = terms.find(x => x.marketId === l.marketId);
    if (!t) throw new Error("The Crank sent no terms for one leg");
    return {
      streamer: d.wallet.address as Address,
      mint: plan.mint as Address,
      collateralMint: d.collateralMint as Address,
      startReading: reading,
      marketId: BigInt(l.marketId),
      name: `${d.coin} ${LABEL[l.menu]}`.slice(0, 64),
      menu: l.menu,
      readingId: BigInt(l.readingId),
      startPinnedAt: plan.startPinnedAt,
      thresholdLamports: BigInt(t.thresholdLamports),
      initialPriceBps: t.initialPriceBps,
    };
  });
}
