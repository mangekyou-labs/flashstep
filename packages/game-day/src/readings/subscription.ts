/** The chain subscription behind Sample progress: `accountNotifications` on a SampleLog, at `confirmed`. */
import { type Address, createSolanaRpcSubscriptions } from "@solana/kit";
import type { AccountUpdates } from "./watch";

export function rpcAccountUpdates(wsUrl: string, onDown?: (e: unknown) => void): AccountUpdates {
  const subs = createSolanaRpcSubscriptions(wsUrl);
  return {
    subscribe(account: Address, onData, signal) {
      const ctl = new AbortController();
      signal?.addEventListener("abort", () => ctl.abort());
      void (async () => {
        try {
          const notes = await subs.accountNotifications(account, { commitment: "confirmed", encoding: "base64" }).subscribe({ abortSignal: ctl.signal });
          for await (const n of notes) onData(Uint8Array.from(atob(n.value.data[0]), c => c.charCodeAt(0)));
        } catch (e) {
          if (!ctl.signal.aborted) onDown?.(e);
        }
      })();
      return () => ctl.abort();
    },
  };
}
