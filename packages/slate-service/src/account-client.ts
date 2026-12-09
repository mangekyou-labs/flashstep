import type { Eligibility, EligibilityLookup } from "./orders.ts";

/** Asks the account service who a session cookie belongs to. The cookie is forwarded; nothing is stored here. */
export function accountEligibility(accountUrl: string, fetchFn: typeof fetch = fetch): EligibilityLookup {
  return async cookie => {
    if (!cookie) return null;
    try {
      const r = await fetchFn(`${accountUrl.replace(/\/$/, "")}/eligibility`, { headers: { cookie }, signal: AbortSignal.timeout(4000) });
      return r.ok ? ((await r.json()) as Eligibility) : null;
    } catch {
      return null; // can't verify: nothing is built
    }
  };
}
