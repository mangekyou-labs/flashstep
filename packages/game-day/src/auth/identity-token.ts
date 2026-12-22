/**
 * The Privy identity token the fee sponsor checks. Privy's `getIdentityToken` makes a network request on every call and
 * fails after a few in a row, so reuse a token for as long as the sponsor would accept it.
 */
type Trader = { userId: string; address: string };
const EXPIRY_MARGIN_SECS = 60;

function usable(token: string | null, who: Trader, now: number): token is string {
  try {
    const payload = token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), c => c.charCodeAt(0))));
    // A token issued before the wallet was linked is valid, but the sponsor would refuse it.
    return claims.sub === who.userId && claims.exp > now + EXPIRY_MARGIN_SECS &&
      JSON.parse(claims.linked_accounts).some((account: { address?: string }) => account.address === who.address);
  } catch {
    return false;
  }
}

export function createIdentityTokens(fetchToken: () => Promise<string | null>, now = () => Date.now() / 1000) {
  let last: string | null = null;
  let pending: Promise<string | null> | null = null;
  /** `held` is the token Privy already has in memory, if any. */
  return async (who: Trader, held: string | null): Promise<string | null> => {
    const reuse = [held, last].find(token => usable(token, who, now()));
    if (reuse) return reuse;
    pending ??= fetchToken().finally(() => { pending = null; });
    return (last = await pending);
  };
}
