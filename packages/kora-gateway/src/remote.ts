import type { BudgetLimits, Reservation } from "./budget.ts";

// The Worker owns the limits. A mismatch with the gateway configuration blocks signing.
export function remoteState(env: NodeJS.ProcessEnv, limits: BudgetLimits) {
  const origin = env.REHEARSAL_ORIGIN;
  const token = env.GATEWAY_TOKEN;
  if (origin === undefined && token === undefined) return null;
  if (!origin || !token || !/^[\w-]{32,128}$/.test(token)) throw new Error("Incomplete Worker configuration");
  const url = new URL(origin);
  if (url.origin !== origin || !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")))
    throw new Error("Invalid Worker origin");
  async function call(body: object) {
    const response = await fetch(origin + "/gateway", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(body, (_, v) => (typeof v === "bigint" ? String(v) : v)),
    });
    if (!response.ok) throw new Error("Shared gateway state unavailable");
    return (await response.json()) as { plans?: unknown; ok?: boolean };
  }
  return {
    async jobs() {
      const { plans } = await call({ op: "catalog" });
      if (!Array.isArray(plans)) throw new Error("Invalid shared catalog");
      return JSON.stringify(plans);
    },
    async reserve(wallet: string, lamports: bigint, atas: number, message: string): Promise<Reservation> {
      const result = await call({ op: "reserve", wallet, lamports, atas, message, limits });
      return result.ok === true
        ? { ok: true, release() {} }
        : { ok: false, reason: "message already reserved or sponsorship limit reached" };
    },
  };
}
