export type Balances = { lamports: number; sol: number; usdc: number; demo: number };

/** Plain JSON-RPC reads. USDC and SOL are mainnet (Games), demo USDC is devnet (Streams). A failed part reads as 0. */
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
      return ((await r.json()) as { result?: T }).result ?? null;
    } catch {
      return null;
    }
  };
  type Tokens = { value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } } }[] };
  const token = async (url: string, mint: string) => {
    const r = await call<Tokens>(url, "getTokenAccountsByOwner", [a.wallet, { mint }, { encoding: "jsonParsed" }]);
    return (r?.value ?? []).reduce((s, v) => s + (v.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0);
  };
  const [sol, usdc, demo] = await Promise.all([
    a.mainnetRpc ? call<{ value: number }>(a.mainnetRpc, "getBalance", [a.wallet]) : null,
    a.mainnetRpc ? token(a.mainnetRpc, a.usdcMint) : 0,
    a.devnetRpc && a.demoMint ? token(a.devnetRpc, a.demoMint) : 0,
  ]);
  const lamports = sol?.value ?? 0;
  return { lamports, sol: lamports / 1e9, usdc, demo };
}
