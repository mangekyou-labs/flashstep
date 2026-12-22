import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { clusterCheck } from "../src/devnet.ts";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

const servers: Server[] = [];
afterEach(() => servers.splice(0).forEach(s => (s.closeAllConnections(), s.close())));

/** A local RPC. `null` answers with a JSON-RPC error, "hang" never answers. */
async function rpc(answer: string | null, asked: string[] = []) {
  const s = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const { id, method } = JSON.parse(raw);
    asked.push(method);
    if (answer === "hang") return;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, ...(answer === null ? { error: { code: -32005, message: "node is behind" } } : { result: answer }) }));
  });
  servers.push(s);
  await new Promise<void>(r => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

describe("telling Devnet by its genesis hash", () => {
  it("is Devnet when every RPC answers with the full Devnet hash", async () => {
    const asked: string[] = [];
    expect(await clusterCheck([await rpc(DEVNET, asked), await rpc(DEVNET, asked)])()).toBe("devnet");
    expect(asked).toEqual(["getGenesisHash", "getGenesisHash"]);
  });

  it.each([["mainnet", MAINNET], ["testnet", TESTNET], ["an unknown cluster", "1".repeat(44)], ["a truncated Devnet hash", DEVNET.slice(0, 32)]])("is the wrong cluster for %s, even beside a Devnet RPC", async (_n, hash) => {
    expect(await clusterCheck([await rpc(DEVNET), await rpc(hash)])()).toBe("wrong");
  });

  it("is unreadable on an RPC error, a timeout, a dead RPC, a malformed URL and no RPC at all", async () => {
    const good = await rpc(DEVNET);
    expect(await clusterCheck([good, await rpc(null)])()).toBe("unreadable");
    expect(await clusterCheck([good, await rpc("hang")], 100)()).toBe("unreadable");
    expect(await clusterCheck([good, "http://127.0.0.1:1"])()).toBe("unreadable");
    expect(await clusterCheck([good, "not a url"])()).toBe("unreadable");
    expect(await clusterCheck([])()).toBe("unreadable");
  });

  it("is the wrong cluster when one RPC is wrong and another cannot be read", async () => {
    expect(await clusterCheck([await rpc(null), await rpc(MAINNET)])()).toBe("wrong");
  });
});
