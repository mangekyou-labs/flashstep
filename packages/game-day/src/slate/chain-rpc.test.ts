import { expect, it, vi } from "vitest";
import { subscribeChainRpc } from "./chain-rpc";

class Socket extends EventTarget {
  static last: Socket;
  sent: string[] = [];
  constructor(public url: string) {
    super();
    Socket.last = this;
  }
  send(message: string) {
    this.sent.push(message);
  }
  close() {
    this.dispatchEvent(new Event("close"));
  }
  receive(message: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
}

it("falls back to owner-filtered program notifications and releases the browser socket", () => {
  const onUpdate = vi.fn();
  const stop = subscribeChainRpc([
    { kind: "position", program: "JUP", rpcUrl: "https://rpc.test/?token=demo", filters: [{ memcmp: { offset: 8, bytes: "Trader" } }] },
  ], onUpdate, Socket as unknown as typeof WebSocket);
  const ws = Socket.last;
  expect(ws.url).toBe("wss://rpc.test/?token=demo");
  ws.dispatchEvent(new Event("open"));
  const request = JSON.parse(ws.sent[0]);
  expect(request).toMatchObject({ method: "programSubscribe", params: ["JUP", { commitment: "confirmed", encoding: "base64", filters: [{ memcmp: { offset: 8, bytes: "Trader" } }] }] });
  ws.receive({ id: request.id, result: 44 });
  const notification = { method: "programNotification", params: { subscription: 44, result: { context: { slot: 705 }, value: { pubkey: "Pub", account: { owner: "JUP", data: ["AQID", "base64"] } } } } };
  ws.receive(notification);
  expect(onUpdate).toHaveBeenCalledWith({ kind: "position", pubkey: "Pub", slot: 705, data: "AQID" });
  stop();
  ws.receive(notification);
  expect(onUpdate).toHaveBeenCalledTimes(1);
});
