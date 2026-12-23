import {
  address, generateKeyPairSigner, getBase64EncodedWireTransaction, getBase64Encoder,
  getCompiledTransactionMessageDecoder, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { executeStreamTrade, NoDevnetWallet, type SimulationPort } from "../src/index.ts";

const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const MINT = address("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const tokenBytes = (n: bigint) => {
  const b = new Uint8Array(165);
  new DataView(b.buffer).setBigUint64(64, n, true);
  return b;
};
const okPort = (): SimulationPort => ({
  getAccountData: async () => tokenBytes(0n),
  getLamports: async () => 0n,
  simulate: async () => ({ err: null, logs: [], unitsConsumed: 1, accounts: [tokenBytes(9_000_000n)], lamports: [] }),
});
const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 1n };

async function fixture(chains: string[]) {
  const [me, payer] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  const calls: { chain: string; tx: Uint8Array }[] = [];
  const wallet = {
    account: { address: me.address, chains },
    async signTransaction(i: { chain: string; transaction: Uint8Array }) {
      calls.push({ chain: i.chain, tx: i.transaction });
      const tx = getTransactionDecoder().decode(i.transaction);
      return Uint8Array.from(getTransactionEncoder().encode(await partiallySignTransaction([me.keyPair], tx)));
    },
  };
  const sent: { url: string; wire: string }[] = [];
  const send = async (url: string, wire: string) => (sent.push({ url, wire }), "sig1");
  const sponsor = {
    getFeePayer: async () => payer.address,
    coSign: async (feePayer: string, wire: string) => {
      expect(feePayer).toBe(payer.address);
      const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
      expect(tx.signatures[me.address]).not.toBeNull();
      return getBase64EncodedWireTransaction(await partiallySignTransaction([payer.keyPair], tx));
    },
  };
  return { me, payer, sponsor, wallet, calls, sent, send };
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
  sponsor: f.sponsor,
  rpcUrl: "https://swqos.example",
  trustedRpcs: ["https://swqos.example"],
  send: f.send,
});

describe("a Stream trade end to end", () => {
  it("uses sponsorship for Devnet fees and ATA rent while the Trader signs the exact simulated message", async () => {
    const f = await fixture(["solana:devnet"]);
    const a = await args(f);
    const simulated: string[] = [];
    const simulate = a.port.simulate;
    a.port.simulate = (wire, watch) => {
      simulated.push(wire);
      return simulate(wire, watch);
    };
    const r = await executeStreamTrade(a);
    expect(f.calls.map(c => c.chain)).toEqual(["solana:devnet"]);
    expect(f.sent[0].url).toBe("https://swqos.example");
    expect(r).toMatchObject({ signature: "sig1", minOutput: 8_820_000n });
    expect(f.calls[0].tx).toEqual(Uint8Array.from(getBase64Encoder().encode(simulated.at(-1)!)));
    const sent = getTransactionDecoder().decode(getBase64Encoder().encode(f.sent[0].wire));
    const message = getCompiledTransactionMessageDecoder().decode(sent.messageBytes);
    if (message.version !== 0) throw new Error("expected a v0 Stream transaction");
    expect(sent.messageBytes).toEqual(getTransactionDecoder().decode(f.calls[0].tx).messageBytes);
    expect(Object.keys(sent.signatures)).toEqual([f.payer.address, f.me.address]);
    expect(Object.values(sent.signatures).every(Boolean)).toBe(true);
    const creates = message.instructions.filter(ix => message.staticAccounts[ix.programAddressIndex] === ATA_PROGRAM);
    expect(creates).toHaveLength(3);
    for (const ix of creates) {
      expect(message.staticAccounts[ix.accountIndices![0]]).toBe(f.payer.address);
      expect(message.staticAccounts[ix.accountIndices![2]]).toBe(f.me.address);
    }
  });

  it("signs a blockhash fetched after the probe, because Devnet blockhashes last well under a minute", async () => {
    const f = await fixture(["solana:devnet"]);
    const a = await args(f);
    const fresh = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
    const simulated: string[] = [];
    const { simulate } = a.port;
    a.port.simulate = (wire, watch) => (simulated.push(wire), simulate(wire, watch));
    let fetches = 0;
    const r = await executeStreamTrade({ ...a, blockhash: async () => ({ blockhash: ++fetches === 1 ? BLOCKHASH.blockhash : fresh, lastValidBlockHeight: BigInt(fetches) }) });
    const lifetime = (tx: Uint8Array) => {
      const message = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(tx).messageBytes);
      return "lifetimeToken" in message ? message.lifetimeToken : undefined;
    };
    expect(fetches).toBe(2);
    expect(lifetime(f.calls[0].tx)).toBe(fresh);
    expect(r.lastValidBlockHeight).toBe(2n);
    expect(f.calls[0].tx).toEqual(Uint8Array.from(getBase64Encoder().encode(simulated.at(-1)!)));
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
    a.port = { ...okPort(), simulate: async () => ({ err: "AccountNotFound", logs: [], unitsConsumed: 0, accounts: [], lamports: [] }) };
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
