import { address, generateKeyPairSigner, getBase64Encoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { executeStreamTrade, NoDevnetWallet, type SimulationPort } from "../src/index.ts";

const MINT = address("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const tokenBytes = (n: bigint) => {
  const b = new Uint8Array(165);
  new DataView(b.buffer).setBigUint64(64, n, true);
  return b;
};
const okPort = (): SimulationPort => ({
  getAccountData: async () => tokenBytes(0n),
  simulate: async () => ({ err: null, logs: [], unitsConsumed: 1, accounts: [tokenBytes(9_000_000n)] }),
});
const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 1n };

async function fixture(chains: string[]) {
  const me = await generateKeyPairSigner();
  const calls: { chain: string; tx: Uint8Array }[] = [];
  const wallet = {
    account: { address: me.address, chains },
    async signTransaction(i: { chain: string; transaction: Uint8Array }) {
      calls.push({ chain: i.chain, tx: i.transaction });
      return i.transaction; // a real wallet would return the signed bytes
    },
  };
  const sent: { url: string; wire: string }[] = [];
  const send = async (url: string, wire: string) => (sent.push({ url, wire }), "sig1");
  return { me, wallet, calls, sent, send };
}

const args = async (f: Awaited<ReturnType<typeof fixture>>) => ({
  market: (await generateKeyPairSigner()).address,
  creator: (await generateKeyPairSigner()).address,
  collateralMint: MINT,
  direction: "UsdcToYes" as const,
  amountIn: 5_000_000n,
  blockhash: BLOCKHASH,
  port: okPort(),
  wallet: f.wallet,
  rpcUrl: "https://swqos.example",
  trustedRpcs: ["https://swqos.example"],
  send: f.send,
});

describe("a Stream trade end to end", () => {
  it("simulates, asks the wallet to sign for solana:devnet, and sends through the trusted RPC", async () => {
    const f = await fixture(["solana:devnet"]);
    const r = await executeStreamTrade(await args(f));
    expect(f.calls.map(c => c.chain)).toEqual(["solana:devnet"]);
    expect(f.sent[0].url).toBe("https://swqos.example");
    expect(r).toMatchObject({ signature: "sig1", minOutput: 8_820_000n });
    // what the wallet saw is what was simulated and sent
    expect(Buffer.from(getBase64Encoder().encode(f.sent[0].wire))).toEqual(Buffer.from(f.calls[0].tx));
  });

  it("a wallet without devnet gets 'Your wallet doesn't support the demo network' and is never asked to sign", async () => {
    const f = await fixture(["solana:mainnet"]);
    await expect(executeStreamTrade(await args(f))).rejects.toThrow(NoDevnetWallet);
    await expect(executeStreamTrade(await args(f))).rejects.toThrow("Your wallet doesn't support the demo network");
    expect(f.calls).toHaveLength(0);
  });

  it("never signs or sends when the simulation fails", async () => {
    const f = await fixture(["solana:devnet"]);
    const a = await args(f);
    a.port = { ...okPort(), simulate: async () => ({ err: "AccountNotFound", logs: [], unitsConsumed: 0, accounts: [] }) };
    await expect(executeStreamTrade(a)).rejects.toThrow(/Simulation failed/);
    expect(f.calls).toHaveLength(0);
    expect(f.sent).toHaveLength(0);
  });

  it("never sends through an RPC that is not trusted", async () => {
    const f = await fixture(["solana:devnet"]);
    const a = await args(f);
    a.rpcUrl = "https://api.devnet.solana.com";
    await expect(executeStreamTrade(a)).rejects.toThrow(/trusted/);
    expect(f.calls).toHaveLength(0);
  });
});
