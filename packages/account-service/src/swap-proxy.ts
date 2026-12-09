import type { IncomingMessage, ServerResponse } from "node:http";

export type SwapProxyDeps = { apiKey?: string; baseUrl?: string; fetchFn?: typeof fetch };

/** Only these reach Jupiter. `payer`, `receiver` and referral fields would switch Jupiter's own gasless sponsorship off. */
const ORDER_PARAMS = ["inputMint", "outputMint", "amount", "taker", "slippageBps"];

/** Browser-safe door to Jupiter's swap API: the key stays here. Returns false when the path isn't a swap path. */
export function createSwapProxy(d: SwapProxyDeps) {
  const base = d.baseUrl ?? "https://api.jup.ag/swap/v2";
  const doFetch = d.fetchFn ?? fetch;
  const headers = { ...(d.apiKey ? { "x-api-key": d.apiKey } : {}) };
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? "", "http://x");
    const reply = (status: number, body: string) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(body);
      return true;
    };
    if (req.method === "GET" && url.pathname === "/swap/order") {
      const out = new URLSearchParams();
      for (const k of ORDER_PARAMS) if (url.searchParams.has(k)) out.set(k, url.searchParams.get(k)!);
      if (!out.get("taker") || !out.get("inputMint") || !out.get("outputMint") || !out.get("amount")) return reply(400, JSON.stringify({ error: "inputMint, outputMint, amount and taker are required" }));
      const r = await doFetch(`${base}/order?${out}`, { headers });
      return reply(r.status, await r.text());
    }
    if (req.method === "POST" && url.pathname === "/swap/execute") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      let b: { signedTransaction?: unknown; requestId?: unknown } = {};
      try {
        b = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {}
      if (typeof b.signedTransaction !== "string" || typeof b.requestId !== "string") return reply(400, JSON.stringify({ error: "signedTransaction and requestId are required" }));
      const r = await doFetch(`${base}/execute`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ signedTransaction: b.signedTransaction, requestId: b.requestId }) });
      return reply(r.status, await r.text());
    }
    return false;
  };
}
