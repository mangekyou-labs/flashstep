/** A null amount means the configured source could not confirm that balance. */
export type Balances = { lamports: number | null; sol: number | null; usdc: number | null; demo: number | null };

/** USDC and SOL are mainnet (Games), Demo USDC is devnet (Streams). Unconfigured sources default to zero. */
export async function fetchBalances(a: {
  wallet: string;
  mainnetRpc?: string;
  devnetRpc?: string;
  usdcMint: string;
  demoMint?: string;
  fetchFn?: typeof fetch;
}): Promise<Balances> {
  const doFetch = a.fetchFn ?? fetch;
  const call = async <T>(url: string, method: string, params: unknown[]): Promise<T | null> => {
    try {
      const r = await doFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (!r.ok) return null;
      const body = (await r.json()) as { result?: T; error?: unknown };
      return body.error ? null : body.result ?? null;
    } catch {
      return null;
    }
  };
  const validAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const readLamports = async (url: string) => {
    const r = await call<{ value: number }>(url, "getBalance", [a.wallet]);
    return validAmount(r?.value) ? r.value : null;
  };
  type TokenAccount = { account?: { data?: { parsed?: { info?: { tokenAmount?: { uiAmount?: number | null; uiAmountString?: string } } } } } };
  const token = async (url: string, mint: string) => {
    const r = await call<{ value: TokenAccount[] }>(url, "getTokenAccountsByOwner", [a.wallet, { mint }, { encoding: "jsonParsed" }]);
    if (!Array.isArray(r?.value)) return null;
    let total = 0;
    for (const entry of r.value) {
      const amount = entry?.account?.data?.parsed?.info?.tokenAmount;
      const value = amount?.uiAmount ?? (amount?.uiAmountString ? Number(amount.uiAmountString) : null);
      if (!validAmount(value)) return null;
      total += value;
    }
    return total;
  };
  const [lamports, usdc, demo] = await Promise.all([
    a.mainnetRpc ? readLamports(a.mainnetRpc) : 0,
    a.mainnetRpc ? token(a.mainnetRpc, a.usdcMint) : 0,
    a.devnetRpc && a.demoMint ? token(a.devnetRpc, a.demoMint) : 0,
  ]);
  return { lamports, sol: lamports === null ? null : lamports / 1e9, usdc, demo };
}
