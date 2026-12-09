/** "Get USDC" and the gasless top-up, both Jupiter swaps through our proxy. No `payer`, no referral: Jupiter's own gasless sponsorship stays on. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const KEEP_LAMPORTS = 20_000_000; // 0.02 SOL kept for Game fees
const MIN_SWAP_LAMPORTS = 10_000_000; // not worth a swap under 0.01 SOL
const TOP_UP_BUFFER = 1.05;

export type SwapPlan = { inputMint: string; outputMint: string; amount: string };

export function getUsdcPlan(a: { lamports: number }): SwapPlan | null {
  const spend = a.lamports - KEEP_LAMPORTS;
  return spend < MIN_SWAP_LAMPORTS ? null : { inputMint: SOL_MINT, outputMint: USDC_MINT, amount: String(spend) };
}

export function topUpPlan(a: { lamports: number; solUsd: number }): SwapPlan | null {
  const gap = KEEP_LAMPORTS - a.lamports;
  if (gap < MIN_SWAP_LAMPORTS / 2) return null;
  const cents = Math.ceil(((gap / 1e9) * a.solUsd * TOP_UP_BUFFER * 100) - 1e-9);
  return { inputMint: USDC_MINT, outputMint: SOL_MINT, amount: String(cents * 10_000) };
}

const fromB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

export async function runSwap(a: {
  base: string;
  taker: string;
  plan: SwapPlan;
  sign: (tx: Uint8Array) => Promise<Uint8Array>;
  fetchFn?: typeof fetch;
}): Promise<{ signature: string }> {
  const doFetch = a.fetchFn ?? fetch;
  const q = new URLSearchParams({ ...a.plan, taker: a.taker });
  const order = (await (await doFetch(`${a.base}/swap/order?${q}`)).json()) as { transaction?: string; requestId?: string; error?: string };
  if (!order.transaction || !order.requestId) throw new Error(order.error ?? "Jupiter has no route for this swap right now");
  const signed = await a.sign(fromB64(order.transaction));
  const res = (await (
    await doFetch(`${a.base}/swap/execute`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ signedTransaction: toB64(signed), requestId: order.requestId }) })
  ).json()) as { status?: string; signature?: string; error?: string };
  if (res.status !== "Success" || !res.signature) throw new Error(res.error ?? "The swap did not go through");
  return { signature: res.signature };
}

/** Dollars per SOL, from a quote for 0.1 SOL. Null when Jupiter has no quote. */
export async function fetchSolUsd(a: { base: string; taker: string; fetchFn?: typeof fetch }): Promise<number | null> {
  try {
    const q = new URLSearchParams({ inputMint: SOL_MINT, outputMint: USDC_MINT, amount: "100000000", taker: a.taker });
    const r = (await (await (a.fetchFn ?? fetch)(`${a.base}/swap/order?${q}`)).json()) as { outAmount?: string };
    return r.outAmount ? (Number(r.outAmount) / 1e6) * 10 : null;
  } catch {
    return null;
  }
}
