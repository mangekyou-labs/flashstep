import { PREDICT_PROGRAM } from "@flashstep/predict-client";
import { JUPITER_PREDICTION_PROGRAM } from "~/games/market-result";
import type { ChainKind, ChainUpdate } from "./client";

type Filter = { dataSize: number } | { memcmp: { offset: number; bytes: string } };
/** An account belongs to a target when it matches every filter of any one set. */
export type ChainTarget = { kind: ChainKind; program: string; rpcUrl: string; filterSets: Filter[][]; wsUrl?: string };
export const discriminatorFilter = (bytes: string): Filter => ({ memcmp: { offset: 0, bytes } });
export const positionFilters = (wallet: string): Filter[] => [
  { dataSize: 204 },
  discriminatorFilter("VZMoMoKgZQb"),
  { memcmp: { offset: 8, bytes: wallet } },
];

const MARKET = discriminatorFilter("dkokXHR3DTw");
/**
 * Anyone can open markets on Predict, and it holds tens of thousands (over 40 MB). So ask only for those our Crank keys
 * opened: a Market's authority is at byte 8. The fork's markets are opened by Streamers, so they are not narrowed.
 */
const marketFilterSets = (program: string, crankKeys: string[]): Filter[][] =>
  program === PREDICT_PROGRAM && crankKeys.length ? crankKeys.map(bytes => [MARKET, { memcmp: { offset: 8, bytes } }]) : [[MARKET]];

export function chainTargets(config: {
  wallet?: string; mainnetRpc?: string; mainnetWs?: string; predictProgram?: string; predictRpc?: string; predictWs?: string;
  readingsProgram?: string; readingsRpc?: string; readingsWs?: string; crankKeys?: string[];
}): ChainTarget[] {
  const targets: ChainTarget[] = [];
  if (config.mainnetRpc && config.wallet) {
    const common = { program: JUPITER_PREDICTION_PROGRAM, rpcUrl: config.mainnetRpc, wsUrl: config.mainnetWs };
    targets.push({ ...common, kind: "position", filterSets: [positionFilters(config.wallet)] });
    targets.push({ ...common, kind: "result", filterSets: [[discriminatorFilter("fDJyys8BJ53")]] });
  }
  if (config.predictRpc && config.predictProgram) targets.push({
    kind: "market", program: config.predictProgram, rpcUrl: config.predictRpc, wsUrl: config.predictWs,
    filterSets: marketFilterSets(config.predictProgram, config.crankKeys ?? []),
  });
  if (config.readingsRpc && config.readingsProgram) targets.push({
    kind: "reading", program: config.readingsProgram, rpcUrl: config.readingsRpc, wsUrl: config.readingsWs, filterSets: [[discriminatorFilter("cQZjcJbkkrL")]],
  });
  return targets;
}

type RpcAccount = { owner?: string; data?: string[] };
type AccountMessage = { pubkey?: string; account?: RpcAccount };
type Reply = {
  id?: number; result?: number; method?: string;
  params?: { subscription?: number; result?: { context?: { slot?: number }; value?: AccountMessage } };
};
const accountData = (account: RpcAccount | undefined, owner: string): string | undefined =>
  account?.owner === owner && account.data?.[1] === "base64" ? account.data[0] : undefined;

export function subscribeChainRpc(targets: ChainTarget[], onUpdate: (update: ChainUpdate) => void, Ctor = WebSocket, onReady?: (target: ChainTarget) => void): () => void {
  const stop = targets.map(target => {
    const url = target.wsUrl ?? target.rpcUrl.replace(/^http/, "ws");
    let active = true;
    let reconnect: ReturnType<typeof setTimeout>;
    let socket: WebSocket | undefined;
    let handshake: ReturnType<typeof setTimeout>;

    const connect = () => {
      let current: WebSocket;
      try {
        current = new Ctor(url);
      } catch {
        return;
      }
      socket = current;
      const pending = new Set(target.filterSets.map((_, i) => i + 1));
      const subscriptions = new Set<number>();
      const retry = () => {
        if (!active || socket !== current) return;
        socket = undefined;
        clearTimeout(handshake);
        current.close();
        reconnect = setTimeout(connect, 2000);
      };
      handshake = setTimeout(retry, 5000);
      current.addEventListener("open", () => {
        if (!active || socket !== current) return;
        target.filterSets.forEach((filters, i) => current.send(JSON.stringify({
          jsonrpc: "2.0", id: i + 1, method: "programSubscribe",
          params: [target.program, { commitment: "confirmed", encoding: "base64", filters }],
        })));
      });
      current.addEventListener("message", event => {
        if (!active || socket !== current) return;
        let message: Reply;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (typeof message?.id === "number" && pending.has(message.id)) {
          if (typeof message.result !== "number" || !Number.isSafeInteger(message.result)) return retry();
          subscriptions.add(message.result);
          pending.delete(message.id);
          if (pending.size) return;
          clearTimeout(handshake);
          onReady?.(target);
          return;
        }
        if (message?.method !== "programNotification" || !subscriptions.has(message.params?.subscription ?? NaN)) return;
        const update = message.params?.result;
        const slot = update?.context?.slot;
        const pubkey = update?.value?.pubkey;
        const data = accountData(update?.value?.account, target.program);
        if (typeof pubkey === "string" && typeof slot === "number" && Number.isSafeInteger(slot) && typeof data === "string") {
          onUpdate({ kind: target.kind, pubkey, slot, data });
        }
      });
      current.addEventListener("error", retry);
      current.addEventListener("close", () => {
        clearTimeout(handshake);
        retry();
      });
    };

    connect();
    return () => {
      active = false;
      clearTimeout(reconnect);
      clearTimeout(handshake);
      socket?.close();
    };
  });
  return () => stop.forEach(close => close());
}

async function readFilterSet(target: ChainTarget, filters: Filter[], signal: AbortSignal): Promise<{ slot: number; accounts: AccountMessage[] }> {
  const response = await fetch(target.rpcUrl, {
    method: "POST", headers: { "content-type": "application/json" }, signal,
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "getProgramAccounts",
      params: [target.program, { commitment: "confirmed", encoding: "base64", filters, withContext: true }],
    }),
  });
  const { result } = await response.json() as { result?: { context: { slot: number }; value: AccountMessage[] } };
  if (!response.ok || !result || !Number.isSafeInteger(result.context?.slot) || !Array.isArray(result.value)) throw new Error("Chain snapshot unavailable");
  return { slot: result.context.slot, accounts: result.value };
}

/** Everything the target matches, as of one slot: the oldest of its reads, so no newer notification is dropped. */
export async function readProgramSnapshot(target: ChainTarget, signal: AbortSignal): Promise<{ slot: number; accounts: ChainUpdate[] }> {
  const reads = await Promise.all(target.filterSets.map(filters => readFilterSet(target, filters, signal)));
  const slot = Math.min(...reads.map(read => read.slot));
  const accounts = reads.flatMap(read => read.accounts).flatMap(account => {
    const data = accountData(account.account, target.program);
    return typeof account.pubkey === "string" && typeof data === "string" ? [{ kind: target.kind, pubkey: account.pubkey, slot, data }] : [];
  });
  return { slot, accounts };
}
