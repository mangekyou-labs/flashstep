import { getAddressDecoder } from "@solana/kit";

export type Holdings = {
  streamerPct: number;
  /** null when the coin's creator wallet is not known. */
  creatorPct: number | null;
  /** True at 5% or more on either wallet: other wallets are not counted, so the figures are "known wallets only". */
  knownWalletsOnly: boolean;
};

const BADGE_PCT = 5n;
/** Pump.fun BondingCurve: `creator` follows `complete` (offset 48). Verified layout, see NOTES (ticket 02). */
const CURVE_CREATOR_OFFSET = 49;

export function creatorFromCurve(data: Uint8Array): string | null {
  if (data.length < CURVE_CREATOR_OFFSET + 32) return null;
  return getAddressDecoder().decode(data.slice(CURVE_CREATOR_OFFSET, CURVE_CREATOR_OFFSET + 32));
}

type Tokens = { value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] };

/**
 * Reads the Streamer's linked wallet and the coin's creator wallet live from a mainnet RPC (nothing cached).
 * Returns null if supply can't be read, so the screen shows nothing rather than a guess.
 */
export async function readHoldings(a: { rpcUrl: string; mint: string; streamer: string; creator: string | null; fetchFn?: typeof fetch }): Promise<Holdings | null> {
  const doFetch = a.fetchFn ?? fetch;
  const call = async <T>(method: string, params: unknown[]): Promise<T> => {
    const r = await doFetch(a.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const out = (await r.json()) as { result?: T };
    if (out.result === undefined) throw new Error(`${method} returned nothing`);
    return out.result;
  };
  const balance = async (owner: string): Promise<bigint> => {
    const r = await call<Tokens>("getTokenAccountsByOwner", [owner, { mint: a.mint }, { encoding: "jsonParsed" }]);
    return r.value.reduce((s, v) => s + BigInt(v.account.data.parsed.info.tokenAmount.amount), 0n);
  };
  try {
    const supply = BigInt((await call<{ value: { amount: string } }>("getTokenSupply", [a.mint])).value.amount);
    if (supply <= 0n) return null;
    const owners = [...new Set([a.streamer, ...(a.creator ? [a.creator] : [])])];
    const held = new Map(await Promise.all(owners.map(async o => [o, await balance(o)] as const)));
    const pct = (b: bigint) => Number((b * 10_000n) / supply) / 100;
    const s = held.get(a.streamer)!;
    const c = a.creator ? held.get(a.creator)! : null;
    const over = (b: bigint) => b * 100n >= supply * BADGE_PCT;
    return { streamerPct: pct(s), creatorPct: c === null ? null : pct(c), knownWalletsOnly: over(s) || (c !== null && over(c)) };
  } catch {
    return null;
  }
}
