export const FAUCET_FAILED = "Demo funds unavailable, try again shortly";

/** Runs the faucet call (Predict's own key pays the fee) and turns any failure into the one line a Trader sees. */
export async function getDemoUsdc(claim: () => Promise<{ signature: string; amount: number }>): Promise<{ ok: boolean; message: string }> {
  try {
    const { amount } = await claim();
    return { ok: true, message: `Added $${amount.toLocaleString("en-US")} demo USDC` };
  } catch {
    return { ok: false, message: FAUCET_FAILED };
  }
}
