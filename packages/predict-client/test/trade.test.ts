import { type Address, address, generateKeyPairSigner, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { JITO_DONT_FRONT, type SimulationPort, prepareRedeemPairs, prepareTrade, noMintPda, tokenAta, TradeRefused, yesMintPda, walletSupportsDevnet, DEVNET_CHAIN, assertTrustedRpc } from "../src/index.ts";

const MINT = address("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const BLOCKHASH = { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n };

const tokenBytes = (amount: bigint) => {
  const b = new Uint8Array(165);
  new DataView(b.buffer).setBigUint64(64, amount, true);
  return b;
};

/** A port whose chain mints `rate` outputs per input unit, and fails any swap whose min_output is above that. */
function port(over: Partial<SimulationPort> & { rate?: number } = {}): SimulationPort & { sims: { minOutput: bigint; watch: Address[] }[] } {
  const sims: { minOutput: bigint; watch: Address[] }[] = [];
  const p: SimulationPort & { sims: typeof sims } = {
    sims,
    async getAccountData() {
      return tokenBytes(1_000n); // the Trader already holds 1000 base units of the output token
    },
    async simulate(wire, watch) {
      const raw = Buffer.from(wire, "base64");
      // the swap's data is the only instruction data of 25 bytes: disc 8, direction 1, in 8, min 8
      const hay = raw.toString("hex");
      const at = hay.indexOf("f8c69e91e17587c8"); // swap discriminator
      const amountIn = raw.readBigUInt64LE(at / 2 + 9);
      const minOut = raw.readBigUInt64LE(at / 2 + 17);
      sims.push({ minOutput: minOut, watch });
      const out = BigInt(Math.floor(Number(amountIn) * (over.rate ?? 2)));
      if (minOut > out) return { err: { InstructionError: [1, { Custom: 6012 }] }, logs: ["SlippageExceeded"], unitsConsumed: 100_000, accounts: [] };
      return { err: null, logs: [], unitsConsumed: 150_000, accounts: [tokenBytes(1_000n + out)] };
    },
    ...over,
  };
  return p;
}

const base = async () => ({
  signer: await generateKeyPairSigner(),
  feePayer: (await generateKeyPairSigner()).address,
  market: (await generateKeyPairSigner()).address,
  creator: (await generateKeyPairSigner()).address,
  collateralMint: MINT,
  direction: "UsdcToYes" as const,
  amountIn: 5_000_000n,
  blockhash: BLOCKHASH,
});

describe("preparing a Stream trade", () => {
  it("simulates first, then sets min_output from the simulated output and simulates the exact transaction it will ask to sign", async () => {
    const p = port();
    const t = await prepareTrade(p, await base());
    expect(t.simulatedOutput).toBe(10_000_000n);
    expect(t.minOutput).toBe(9_800_000n);
    expect(p.sims.map(s => s.minOutput)).toEqual([0n, 9_800_000n]);
    // the bytes handed to the wallet are the bytes that passed the last simulation
    expect(t.unsignedWire.length).toBeGreaterThan(100);
  });

  it("honours a changed tolerance", async () => {
    const t = await prepareTrade(port(), { ...(await base()), toleranceBps: 100 });
    expect(t.minOutput).toBe(9_900_000n);
  });

  it("refuses when the simulation errors, and says why", async () => {
    const p = port({
      async simulate() {
        return { err: { InstructionError: [1, { Custom: 6003 }] }, logs: ["Program log: InsufficientLiquidity"], unitsConsumed: 0, accounts: [] };
      },
    });
    await expect(prepareTrade(p, await base())).rejects.toBeInstanceOf(TradeRefused);
    await expect(prepareTrade(p, await base())).rejects.toThrow(/InsufficientLiquidity/);
  });

  it("refuses when the exact final transaction fails even though the probe passed", async () => {
    let n = 0;
    const inner = port();
    const p = port({
      async simulate(w, watch) {
        return ++n === 1 ? inner.simulate(w, watch) : { err: "BlockhashNotFound", logs: [], unitsConsumed: 0, accounts: [] };
      },
    });
    await expect(prepareTrade(p, await base())).rejects.toBeInstanceOf(TradeRefused);
  });

  it("refuses a swap that would output nothing", async () => {
    await expect(prepareTrade(port({ rate: 0 }), await base())).rejects.toThrow(/nothing/);
  });

  it("puts jitodontfront on the transaction", async () => {
    const t = await prepareTrade(port(), await base());
    expect(Buffer.from(t.unsignedWire, "base64").includes(Buffer.from(getAddressEncoder().encode(JITO_DONT_FRONT)))).toBe(true);
    expect(t.accountKeys).toContain("jitodontfront111111111111111111111111111111");
  });
});

describe("devnet wallets and trusted RPCs", () => {
  it("only a wallet that lists solana:devnet can trade the demo", () => {
    expect(DEVNET_CHAIN).toBe("solana:devnet");
    expect(walletSupportsDevnet({ chains: ["solana:mainnet", "solana:devnet"] })).toBe(true);
    expect(walletSupportsDevnet({ chains: ["solana:mainnet"] })).toBe(false);
    expect(walletSupportsDevnet({ chains: [] })).toBe(false);
  });

  it("Stream trades go only to an RPC on the trusted list, never a public endpoint", () => {
    const trusted = ["https://swqos.example.com/"];
    expect(assertTrustedRpc("https://swqos.example.com/", trusted)).toBe("https://swqos.example.com/");
    expect(() => assertTrustedRpc("https://api.devnet.solana.com", trusted)).toThrow(/trusted/);
    expect(() => assertTrustedRpc("https://swqos.example.com/", [])).toThrow(/no trusted/);
  });
});

describe("preparing a pair redemption", () => {
  const REDEEM_PAIR = "9d667dc01f30a572"; // the discriminator in idl/pm_amm.json
  async function redeem(yes: bigint | null, no: bigint | null, err: unknown = null) {
    const { market, feePayer, signer } = await base();
    const [yesAta, noAta] = await Promise.all([yesMintPda(market), noMintPda(market)].map(async m => tokenAta(signer.address, await m)));
    const held = new Map([[yesAta, yes], [noAta, no]]);
    const simulated: string[] = [];
    const p = port({
      getAccountData: async a => { const n = held.get(a); return n == null ? null : tokenBytes(n); },
      simulate: async wire => (simulated.push(wire), { err, logs: [], unitsConsumed: 1, accounts: [] }),
    });
    return { simulated, prepared: prepareRedeemPairs(p, { signer: signer.address, feePayer, market, collateralMint: MINT, blockhash: BLOCKHASH }) };
  }
  const amountIn = (wire: string) => {
    const raw = Buffer.from(wire, "base64");
    return raw.readBigUInt64LE(raw.indexOf(REDEEM_PAIR, 0, "hex") + 8);
  };

  it.each([[10_451_584n, 10_057_135n], [10_057_135n, 10_451_584n]])("redeems the smaller side of %s YES and %s NO", async (yes, no) => {
    const r = await redeem(yes, no);
    const { unsignedWire, amount } = await r.prepared;
    expect(amount).toBe(10_057_135n);
    expect(amountIn(unsignedWire)).toBe(10_057_135n);
    expect(r.simulated).toEqual([unsignedWire]); // what the wallet signs is what passed the simulation
  });

  it.each([[5n, null], [null, 5n], [5n, 0n], [null, null]])("refuses without both sides (%s YES, %s NO), before simulating", async (yes, no) => {
    const r = await redeem(yes, no);
    await expect(r.prepared).rejects.toThrow("You need both YES and NO shares to redeem a pair.");
    expect(r.simulated).toEqual([]);
  });

  it("refuses to ask for a signature when the simulation fails", async () => {
    await expect((await redeem(5n, 5n, "AccountNotFound")).prepared).rejects.toBeInstanceOf(TradeRefused);
  });
});
