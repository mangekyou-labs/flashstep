import { address, createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import type { MarketUpdate, SubscribeMarket } from "./broadcast";

/** Take a snapshot and stream account changes. A failed socket reconnects and re-reads the account. */
export function subscribeBroadcastAccounts(http: string, websocket?: string): SubscribeMarket {
  const rpc = createSolanaRpc(http);
  const ws = new URL(websocket ?? http);
  if (!websocket) ws.protocol = ws.protocol === "https:" ? "wss:" : "ws:";
  const subscriptions = createSolanaRpcSubscriptions(ws.href);
  const config = { commitment: "processed", encoding: "base64" } as const;
  return (market, onUpdate) => {
    const abort = new AbortController();
    const key = address(market);
    let latest: MarketUpdate | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const publish = (slot: bigint, owner: string, encoded: string) => {
      if (abort.signal.aborted || latest && slot < latest.slot) return;
      latest = { slot, owner, data: Uint8Array.from(atob(encoded), c => c.charCodeAt(0)) };
      onUpdate(latest);
    };
    const read = () => rpc.getAccountInfo(key, config).send({ abortSignal: AbortSignal.any([abort.signal, AbortSignal.timeout(5_000)]) })
      .then(({ context, value }) => {
        if (value) publish(context.slot, value.owner, value.data[0]);
      })
      .catch(() => {});
    const connect = async () => {
      void read();
      try {
        const updates = await subscriptions.accountNotifications(key, config).subscribe({ abortSignal: abort.signal });
        void read(); // Covers changes between the initial read and the subscription acknowledgement.
        for await (const { context, value } of updates) publish(context.slot, value.owner, value.data[0]);
      } catch {
        // Keep the last reading visible during a provider interruption.
      }
      if (!abort.signal.aborted) retry = setTimeout(() => void connect(), 1_000);
    };
    void connect();
    // The marginal price can change as time passes, even without a trade changing the reserves.
    const clock = setInterval(() => { if (latest) onUpdate(latest); }, 250);
    return () => {
      abort.abort();
      clearTimeout(retry);
      clearInterval(clock);
    };
  };
}
