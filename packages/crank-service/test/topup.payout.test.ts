// The journaled payout against a scripted JSON-RPC server on this machine: what it will and will not sign.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Address, generateKeyPairSigner } from "@solana/kit";
import { afterEach, beforeEach, expect, it } from "vitest";
import { TopUpShort } from "../src/keeper.ts";
import { rpcSplitPayout } from "../src/topup.ts";

let server: Server;
let dir: string;
let url: string;
/** Demo USDC in the wallet, the finalized block height, and the status every signature has. */
const chain = { held: 0n, height: 100, status: null as null | { confirmationStatus: string; err: unknown } };

beforeEach(async () => {
  Object.assign(chain, { held: 10n, height: 100, status: null });
  dir = await mkdtemp(join(tmpdir(), "payout-"));
  server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const { id, method, params } = JSON.parse(body);
    const token = Buffer.alloc(165);
    token.writeBigUInt64LE(chain.held, 64);
    const context = { slot: 1 };
    const result = {
      getAccountInfo: () => ({ context, value: { data: [token.toString("base64"), "base64"], executable: false, lamports: 1, owner: "11111111111111111111111111111111", space: 165 } }),
      getLatestBlockhash: () => ({ context, value: { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 250 } }),
      getBlockHeight: () => chain.height,
      getSignatureStatuses: () => ({ context, value: params[0].map(() => chain.status && { slot: 1, confirmations: null, ...chain.status }) }),
      sendTransaction: () => "sig",
    }[method as string]!();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true, force: true });
});

const A = "A" as Address;
const B = "B" as Address;
async function setup() {
  const signer = await generateKeyPairSigner();
  const funds = { source: signer.address, amount: 6n };
  const payout = rpcSplitPayout(url, signer, dir);
  return { pay: (m: Address) => payout(m, 0, [], funds), restarted: (m: Address) => rpcSplitPayout(url, signer, dir)(m, 0, [], funds) };
}
const journaled = async () => (await readdir(join(dir, "pending"))).sort();

it("does not sign a second Split against money the first has yet to take, even after a restart", async () => {
  const { pay, restarted } = await setup();
  const errors = (await Promise.allSettled([pay(A), pay(B)])).map(r => String((r as PromiseRejectedResult).reason));
  for (const e of errors) expect(e).toMatch(/awaiting finalization/);
  expect(errors.filter(e => /not signed yet/.test(e))).toHaveLength(1); // whichever came second
  const second = /not signed yet/.test(errors[0]) ? A : B;
  await expect(restarted(second)).rejects.toThrow(/not signed yet/);
  expect(await journaled()).toEqual([second === A ? "B-0.json" : "A-0.json"]);

  // The first lands. Now the wallet really is short, and it is funded.
  Object.assign(chain, { status: { confirmationStatus: "confirmed", err: null }, held: 4n });
  await expect(pay(second)).rejects.toThrow(TopUpShort);
  chain.held = 6n;
  await expect(pay(second)).rejects.toThrow(/awaiting finalization/);
  expect(await journaled()).toEqual(["A-0.json", "B-0.json"]);
});

it("signs both at once when the wallet covers both", async () => {
  chain.held = 12n;
  const { pay } = await setup();
  await Promise.allSettled([pay(A), pay(B)]);
  expect(await journaled()).toEqual(["A-0.json", "B-0.json"]);
});

it("stops counting a batch that expired or failed", async () => {
  const { pay } = await setup();
  await pay(A).catch(() => {});
  chain.height = 251;
  await pay(B).catch(() => {});
  expect(await journaled()).toEqual(["A-0.json", "B-0.json"]);
});

it("still replays a batch journaled before amounts were kept", async () => {
  const { pay } = await setup();
  await pay(A).catch(() => {});
  const path = join(dir, "pending", "A-0.json");
  const { amount, ...old } = JSON.parse(await readFile(path, "utf8"));
  expect(amount).toBe("6");
  await writeFile(path, JSON.stringify(old));
  chain.status = { confirmationStatus: "finalized", err: null };
  expect(await pay(A)).toMatch(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/);
  await pay(B); // and an old file beside it does not stop another payout
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(old);
});
