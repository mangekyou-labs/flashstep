import { FORK_PROGRAM, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { afterEach, expect, it, vi } from "vitest";
import { chainTargets, readProgramSnapshot, subscribeChainRpc } from "./chain-rpc";

afterEach(() => vi.unstubAllGlobals());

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
    { kind: "position", program: "JUP", rpcUrl: "https://rpc.test/?token=demo", filterSets: [[{ memcmp: { offset: 8, bytes: "Trader" } }]] },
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

const discriminator = { memcmp: { offset: 0, bytes: "dkokXHR3DTw" } };
const by = (bytes: string) => ({ memcmp: { offset: 8, bytes } });
const marketTarget = (predictProgram: string, crankKeys?: string[]) =>
  chainTargets({ predictProgram, predictRpc: "https://rpc.test", crankKeys }).find(target => target.kind === "market")!;

it("asks Predict only for markets our Crank keys opened, and leaves the fork alone", () => {
  expect(marketTarget(PREDICT_PROGRAM, ["CrankA", "CrankB"]).filterSets).toEqual([[discriminator, by("CrankA")], [discriminator, by("CrankB")]]);
  expect(marketTarget(PREDICT_PROGRAM).filterSets).toEqual([[discriminator]]);
  expect(marketTarget(FORK_PROGRAM, ["CrankA"]).filterSets).toEqual([[discriminator]]);
});

it("reads every Crank key's markets as of the oldest slot read", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const key = JSON.parse(String(init.body)).params[1].filters[1].memcmp.bytes;
    return Response.json({ result: { context: { slot: key === "CrankA" ? 90 : 80 }, value: [{ pubkey: `${key}-market`, account: { owner: PREDICT_PROGRAM, data: ["AQID", "base64"] } }] } });
  }));
  const { slot, accounts } = await readProgramSnapshot(marketTarget(PREDICT_PROGRAM, ["CrankA", "CrankB"]), new AbortController().signal);
  expect(slot).toBe(80);
  expect(accounts.map(account => [account.pubkey, account.slot])).toEqual([["CrankA-market", 80], ["CrankB-market", 80]]);
});

it("is ready once every Crank key's subscription is live, and hears all of them", () => {
  const onUpdate = vi.fn();
  const onReady = vi.fn();
  const stop = subscribeChainRpc([marketTarget(PREDICT_PROGRAM, ["CrankA", "CrankB"])], onUpdate, Socket as unknown as typeof WebSocket, onReady);
  const ws = Socket.last;
  ws.dispatchEvent(new Event("open"));
  const ids = ws.sent.map(message => JSON.parse(message).id);
  ws.receive({ id: ids[0], result: 7 });
  expect(onReady).not.toHaveBeenCalled();
  ws.receive({ id: ids[1], result: 8 });
  expect(onReady).toHaveBeenCalledTimes(1);
  for (const subscription of [7, 8, 9]) {
    ws.receive({ method: "programNotification", params: { subscription, result: { context: { slot: 1 }, value: { pubkey: `sub${subscription}`, account: { owner: PREDICT_PROGRAM, data: ["AQID", "base64"] } } } } });
  }
  expect(onUpdate.mock.calls.map(([update]) => update.pubkey)).toEqual(["sub7", "sub8"]);
  stop();
});
