/** A `programSubscribe` feed over a plain JSON-RPC websocket (Node's global WebSocket, so no dependency). One socket per program, at `confirmed`. */
import type { ChainFeed } from "./chain-hub.ts";

type WS = {
  addEventListener(type: string, f: (e: any) => void): void;
  send(s: string): void;
  close(): void;
};
type WSCtor = new (url: string) => WS;

export function wsProgramFeed(url: string, Ctor: WSCtor = WebSocket as unknown as WSCtor, filters?: { dataSize?: number; memcmp?: { offset: number; bytes: string } }[]): ChainFeed {
  let nextId = 1;
  return {
    subscribe(program, h) {
      const ws = new Ctor(url);
      const id = nextId++;
      let off = false;
      let subId: number | undefined;
      const timer = setTimeout(() => down(new Error("subscription acknowledgment timed out")), 5000).unref();
      const down = (e?: unknown) => {
        if (off) return;
        off = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          /* already closed */
        }
        h.onDown(e);
      };
      ws.addEventListener("open", () => {
        if (off) return;
        try {
          ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "programSubscribe", params: [program, { commitment: "confirmed", encoding: "base64", filters }] }));
        } catch (e) {
          down(e);
        }
      });
      ws.addEventListener("message", ev => {
        if (off) return;
        let m: any;
        try {
          m = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
        } catch {
          return;
        }
        if (m?.id === id) {
          if (!Number.isSafeInteger(m.result)) return down(m.error);
          subId = m.result;
          clearTimeout(timer);
          h.onReady?.();
          return;
        }
        if (m?.method !== "programNotification" || subId === undefined || m.params?.subscription !== subId) return;
        const update = m.params.result;
        const account = update?.value?.account;
        if (typeof update?.value?.pubkey !== "string" || !Number.isSafeInteger(update?.context?.slot) || typeof account?.data?.[0] !== "string" || account.data[1] !== "base64") return;
        if (account.owner !== undefined && account.owner !== program && account.lamports !== 0) return;
        const bytes = Buffer.from(account.data[0], "base64");
        h.onAccount({ pubkey: update.value.pubkey, slot: update.context.slot, data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) });
      });
      ws.addEventListener("close", () => down());
      ws.addEventListener("error", e => down(e));
      return () => {
        if (off) return;
        off = true;
        clearTimeout(timer);
        ws.close();
      };
    },
  };
}
