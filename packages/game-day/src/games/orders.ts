/** Browser side of a Game trade: the Slate service builds, we simulate the exact transaction, the Trader signs, the Slate service submits. */
export type GameOrder =
  | { kind: "buy"; marketId: string; isYes: boolean; usd: number; expectedPriceCents: number }
  | { kind: "sell"; positionPubkey: string }
  | { kind: "claim"; positionPubkey: string };

export class GameOrderError extends Error {
  reason: string;
  priceCents?: number;
  constructor(message: string, reason: string, priceCents?: number) {
    super(message);
    this.reason = reason;
    this.priceCents = priceCents;
  }
}

const fromB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

export async function runGameOrder(a: {
  base: string;
  rpc: string;
  order: GameOrder;
  sign: (tx: Uint8Array) => Promise<Uint8Array>;
  fetchFn?: typeof fetch;
}): Promise<{ signature: string }> {
  const doFetch = a.fetchFn ?? fetch;
  const post = (url: string, body: unknown, credentials?: RequestCredentials) =>
    doFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...(credentials ? { credentials } : {}) });

  const built = await post(`${a.base}/game/orders`, a.order, "include");
  const order = (await built.json().catch(() => ({}))) as { transaction?: string; execution?: { context?: unknown }; error?: string; reason?: string; priceCents?: number };
  if (!built.ok || !order.transaction) throw new GameOrderError(order.error ?? "Games are unavailable right now", order.reason ?? "upstream", order.priceCents);

  // Simulate the exact bytes. This previews the deposit only: the fill happens on Polymarket.
  const sim = (await (
    await post(a.rpc, { jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: [order.transaction, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }] })
  ).json()) as { result?: { value?: { err?: unknown } }; error?: unknown };
  if (!sim.result || sim.result.value?.err) throw new GameOrderError("The simulation failed, so we won't ask your wallet to sign. Nothing was spent.", "simulation");

  const signed = await a.sign(fromB64(order.transaction));
  const ex = await post(`${a.base}/game/execute`, { signedTransaction: toB64(signed), ...(order.execution?.context ? { context: order.execution.context } : {}) }, "include");
  const res = (await ex.json().catch(() => ({}))) as { status?: string; signature?: string; error?: string };
  if (!ex.ok || res.status !== "Success" || !res.signature) throw new GameOrderError(res.error ?? "The order did not go through", "execute");
  return { signature: res.signature };
}

/**
 * Claims one position: the Slate service builds Jupiter's claim, we simulate it, the Trader signs, and it goes straight
 * to the chain (Jupiter's claim docs submit it that way, not through `/execute`). A null signature means Jupiter says
 * no claim is needed because the payout settles on its own.
 */
export async function runGameClaim(a: {
  base: string;
  rpc: string;
  positionPubkey: string;
  sign: (tx: Uint8Array) => Promise<Uint8Array>;
  fetchFn?: typeof fetch;
}): Promise<{ signature: string | null }> {
  const doFetch = a.fetchFn ?? fetch;
  const post = (url: string, body: unknown, credentials?: RequestCredentials) =>
    doFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...(credentials ? { credentials } : {}) });
  const rpc = async (method: string, params: unknown[]) => (await (await post(a.rpc, { jsonrpc: "2.0", id: 1, method, params })).json()) as { result?: any; error?: unknown };

  const built = await post(`${a.base}/game/orders`, { kind: "claim", positionPubkey: a.positionPubkey }, "include");
  const claim = (await built.json().catch(() => ({}))) as { transaction?: string; error?: string; reason?: string };
  if (!built.ok) throw new GameOrderError(claim.error ?? "Claims are unavailable right now", claim.reason ?? "upstream");
  if (!claim.transaction) return { signature: null };

  const sim = await rpc("simulateTransaction", [claim.transaction, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }]);
  if (!sim.result || sim.result.value?.err) throw new GameOrderError("The simulation failed, so we won't ask your wallet to sign. Nothing was claimed.", "simulation");
  const signed = await a.sign(fromB64(claim.transaction));
  const sent = await rpc("sendTransaction", [toB64(signed), { encoding: "base64", preflightCommitment: "confirmed" }]);
  if (typeof sent.result !== "string") throw new GameOrderError("The claim did not go through", "execute");
  return { signature: sent.result };
}

/** Held Games, read through the Slate service's proxy. Null on any failure, so the screen keeps what it last had. */
export async function fetchGamePositions(base: string, owner: string, fetchFn: typeof fetch = fetch): Promise<unknown[] | null> {
  try {
    const r = await fetchFn(`${base}/game/positions?ownerPubkey=${encodeURIComponent(owner)}`);
    if (!r.ok) return null;
    return ((await r.json()) as { data?: unknown[] }).data ?? [];
  } catch {
    return null;
  }
}
