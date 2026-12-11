import type { Recap, RecapResult } from "~/share/recap";
import type { AlertPrefs } from "~/alerts/alerts";
import type { AccountApi } from "./wallet-signin";

export const ACCOUNT_BROWSER_BASE = "/api/account";

export type StreamerAttribution = { traders: number; volume: { game: string; demo: string; through: number } | null };

export type Me = { wallet: string; via: "email" | "wallet"; follows: string[]; acks: { stream: boolean; game: boolean }; /** On the OFAC list: Games read-only for this wallet. */ ofac?: boolean };

/** Browser side of the account service. The session lives in an httpOnly cookie, so every call sends credentials. */
export function createAccountClient(base: string, fetchFn: typeof fetch = fetch) {
  async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<{ status: number; json: T }> {
    const r = await fetchFn(`${base}${path}`, {
      method,
      signal,
      credentials: "include",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok && r.status !== 401) throw new Error(json.error ?? `Account service answered ${r.status}`);
    if (!r.ok && path !== "/me") throw new Error(json.error ?? "Sign in first");
    return { status: r.status, json };
  }
  return {
    challenge: (address: string) => call<Awaited<ReturnType<AccountApi["challenge"]>>>("POST", "/auth/challenge", { address }).then(r => r.json),
    wallet: (b: { address: string; message: string; signature: string }) => call<{ wallet: string }>("POST", "/auth/wallet", b).then(r => r.json),
    privy: (accessToken: string) => call<{ wallet: string }>("POST", "/auth/privy", { accessToken }).then(r => r.json),
    me: async (signal?: AbortSignal): Promise<Me | null> => {
      const r = await call<Me>("GET", "/me", undefined, signal);
      return r.status === 401 ? null : r.json;
    },
    mergeFollows: (follows: string[]) => call<{ follows: string[] }>("POST", "/follows/merge", { follows }).then(r => r.json.follows),
    setFollows: (follows: string[]) => call<{ follows: string[] }>("PUT", "/follows", { follows }).then(r => r.json.follows),
    acknowledge: (kind: "stream" | "game") => call<{ recorded: boolean }>("POST", "/acks", { kind }).then(r => r.json),
    recap: (wallet: string) => call<RecapResult>("GET", `/recap?wallet=${encodeURIComponent(wallet)}`).then(r => r.json),
    shareRecap: (wallet: string, date: string) => call<{ id: string; recap: Recap }>("POST", "/recap/share", { wallet, date }).then(r => r.json),
    streamerAttribution: (wallet: string) =>
      call<StreamerAttribution>("GET", `/streamer/attribution?wallet=${encodeURIComponent(wallet)}`).then(r => r.json),
    alerts: () => call<AlertPrefs>("GET", "/alerts").then(r => r.json),
    setAlerts: (prefs: AlertPrefs) => call<AlertPrefs>("PUT", "/alerts", prefs).then(r => r.json),
    signOut: () => call("POST", "/auth/logout", {}).then(() => undefined),
  };
}
export type AccountClient = ReturnType<typeof createAccountClient>;
