/** A `programSubscribe` feed over a plain JSON-RPC websocket (Node's global WebSocket, so no dependency). One socket per program, at `confirmed`. */
import type { ChainFeed } from "./chain-hub.ts";

type WS = {
  addEventListener(type: string, f: (e: any) => void): void;
  send(s: string): void;
  close(): void;
};
type WSCtor = new (url: string) => WS;

export function wsProgramFeed(url: string, Ctor: WSCtor = WebSocket as unknown as WSCtor): ChainFeed {
  let nextId = 1;
  return {
    subscribe(program, h) {
      const ws = new Ctor(url);
      const id = nextId++;
      let off = false;
      let subId: number | undefined;
      const down = (e?: unknown) => {
        if (off) return;
        off = true;
        try {
          ws.close();
        } catch {
          /* already closed */
        }
        h.onDown(e);
      };
      ws.addEventListener("open", () =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "programSubscribe", params: [program, { commitment: "confirmed", encoding: "base64" }] })),
      );
      ws.addEventListener("message", ev => {
        let m: any;
        try {
          m = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
        } catch {
          return;
        }
        if (m.id === id) return m.error ? down(m.error) : void (subId = m.result);
        if (m.method !== "programNotification" || (subId !== undefined && m.params?.subscription !== subId)) return;
        const r = m.params.result;
        h.onAccount({ pubkey: r.value.pubkey, slot: r.context.slot, data: Uint8Array.from(Buffer.from(r.value.account.data[0], "base64")) });
      });
      ws.addEventListener("close", () => down());
      ws.addEventListener("error", e => down(e));
      return () => {
        if (off) return;
        off = true;
        ws.close();
      };
    },
  };
}
