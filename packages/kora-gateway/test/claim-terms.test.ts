import { type Address, generateKeyPairSigner } from "@solana/kit";
import { SYSTEM } from "./helpers.ts";
import { noMintPda, TOKEN_PROGRAM, tokenAta, yesMintPda } from "@flashstep/predict-client";
import { describe, expect, it } from "vitest";
import { type ClaimChain, claimTermsReader, MAX_LOOKUPS, type SeenTransaction } from "../src/claim-terms.ts";

const RENT = 754_475n; // what Devnet charged on 2026-12-22
const WALLET_RENT = 329_600n; // the same rate, for an account without data

async function world() {
  const [payer, trader, market] = await Promise.all([0, 1, 2].map(async () => (await generateKeyPairSigner()).address));
  const [yes, no] = await Promise.all([yesMintPda(market), noMintPda(market)].map(async mint => tokenAta(trader, await mint)));
  const accounts = new Map<Address, { owner: Address; lamports: bigint }>();
  /** Newest first, like the RPC answers. */
  const history = new Map<Address, string[]>();
  const transactions = new Map<string, SeenTransaction | null>();
  const calls: string[] = [];
  let n = 0;
  const seen = (feePayer: Address, touched: SeenTransaction["accounts"]) => {
    const signature = `sig${++n}`;
    transactions.set(signature, { feePayer, accounts: touched });
    for (const a of touched) history.set(a.address, [signature, ...history.get(a.address) ?? []]);
    return signature;
  };
  const create = (feePayer: Address, ...atas: Address[]) => {
    for (const a of atas) accounts.set(a, { owner: TOKEN_PROGRAM, lamports: RENT });
    return seen(feePayer, atas.map(address => ({ address, before: 0n, after: RENT, wasToken: false, isToken: true })));
  };
  const trade = (feePayer: Address, ...atas: Address[]) =>
    seen(feePayer, atas.map(address => ({ address, before: RENT, after: RENT, wasToken: true, isToken: true })));
  const close = (feePayer: Address, ata: Address) => {
    accounts.delete(ata);
    return seen(feePayer, [{ address: ata, before: RENT, after: 0n, wasToken: true, isToken: false }]);
  };
  const chain: ClaimChain = {
    getAccount: async a => accounts.get(a) ?? null,
    rentFor: async size => (size === 0 ? WALLET_RENT : RENT),
    signatures: async a => (calls.push(`signatures ${a}`), history.get(a) ?? []),
    transaction: async s => (calls.push(s), transactions.get(s) ?? null),
  };
  const logs: Record<string, unknown>[] = [];
  let now = 1_000;
  const read = claimTermsReader({ payer, chain, now: () => now, log: e => logs.push(e) });
  return { payer, trader, market, yes, no, accounts, history, transactions, calls, logs, chain, create, trade, close, read: () => read(trader, market), advance: (s: number) => (now += s) };
}

describe("what a claim gives back to the sponsor", () => {
  it("is the rent of both outcome accounts when the sponsor created them", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    w.trade(w.payer, w.yes);
    expect(await w.read()).toEqual({ missing: [], refundLamports: 2n * RENT });
  });

  it("leaves out an account the Trader paid for", async () => {
    const w = await world();
    w.create(w.trader, w.yes);
    w.create(w.payer, w.no);
    expect((await w.read()).refundLamports).toBe(RENT);
  });

  it("looks at the latest creation, not the first", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    w.close(w.trader, w.yes);
    w.create(w.trader, w.yes);
    expect((await w.read()).refundLamports).toBe(RENT);
  });

  it("does not take lamports that somebody added later or sent ahead", async () => {
    const w = await world();
    w.accounts.set(w.trader, { owner: SYSTEM, lamports: 1_000_000_000n });
    w.create(w.payer, w.yes);
    w.accounts.get(w.yes)!.lamports += 500n;
    w.accounts.set(w.no, { owner: TOKEN_PROGRAM, lamports: RENT });
    const signature = w.create(w.payer, w.no);
    w.transactions.set(signature, { feePayer: w.payer, accounts: [{ address: w.no, before: 100n, after: RENT, wasToken: false, isToken: true }] });
    expect((await w.read()).refundLamports).toBe(RENT + RENT - 100n);
  });

  it("leaves a zero-SOL Trader their rent minimum when a stray lamport would otherwise make the claim fail", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    w.accounts.get(w.yes)!.lamports += 1n;
    expect((await w.read()).refundLamports).toBe(2n * RENT + 1n - WALLET_RENT);
  });

  it("counts an account this claim has to create first, because the sponsor pays for it", async () => {
    const w = await world();
    w.create(w.trader, w.yes);
    expect(await w.read()).toEqual({ missing: ["no"], refundLamports: RENT });
  });

  it("refuses when neither account exists: there is nothing to claim, and the rent would go to the Trader", async () => {
    const w = await world();
    await expect(w.read()).rejects.toThrow(/nothing to claim/);
  });

  it("leaves the rent with the Trader when the history does not say who paid, and logs it", async () => {
    const w = await world();
    w.create(w.payer, w.yes);
    w.accounts.set(w.no, { owner: TOKEN_PROGRAM, lamports: RENT }); // no history at all
    expect((await w.read()).refundLamports).toBe(RENT);
    expect(w.logs).toEqual([expect.objectContaining({ rent: "payer unknown", account: w.no })]);
  });

  it("does not guess past a transaction it cannot read", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    w.transactions.set(w.trade(w.trader, w.yes), null);
    expect((await w.read()).refundLamports).toBe(RENT); // only the NO account's
  });

  it("still lets the Trader claim when the history cannot be read", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    w.chain.signatures = async () => { throw new Error("HTTP 429"); };
    expect(await w.read()).toEqual({ missing: [], refundLamports: 0n });
  });

  it("does not answer when the accounts themselves cannot be read, and tries again next time", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    const { getAccount } = w.chain;
    w.chain.getAccount = async () => { throw new Error("HTTP 429"); };
    await expect(w.read()).rejects.toThrow(/could not be read/);
    w.chain.getAccount = getAccount;
    expect((await w.read()).refundLamports).toBe(2n * RENT);
  });

  it("gives the same answer for a while without asking the chain again, then looks again", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    await Promise.all([w.read(), w.read()]);
    const asked = w.calls.length;
    await w.read();
    expect(w.calls.length).toBe(asked);
    w.advance(121);
    await w.read();
    expect(w.calls.length).toBeGreaterThan(asked);
  });

  it("looks up only what is new when asked again, however long the history is", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    for (let i = 0; i < 25; i++) w.trade(w.payer, w.yes, w.no);
    await w.read();
    w.advance(121);
    const newer = w.trade(w.payer, w.yes, w.no);
    w.calls.length = 0;
    expect((await w.read()).refundLamports).toBe(2n * RENT);
    expect(w.calls.filter(c => !c.startsWith("signatures"))).toEqual([newer]);
  });

  it("looks up a history without a creation only once", async () => {
    const w = await world();
    w.create(w.payer, w.yes);
    w.accounts.set(w.no, { owner: TOKEN_PROGRAM, lamports: RENT });
    for (let i = 0; i < 25; i++) w.trade(w.trader, w.no);
    await w.read();
    w.advance(121);
    w.calls.length = 0;
    expect((await w.read()).refundLamports).toBe(RENT);
    expect(w.calls.filter(c => !c.startsWith("signatures"))).toEqual([]);
  });

  it("notices that an account was closed and created again since it last looked", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    await w.read();
    w.advance(121);
    w.close(w.trader, w.yes);
    w.create(w.trader, w.yes);
    expect((await w.read()).refundLamports).toBe(RENT);
  });

  it("does not start again while a slow look is still running", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    const { transaction } = w.chain;
    let go = () => {};
    const gate = new Promise<void>(resolve => (go = resolve));
    w.chain.transaction = async s => (await gate, transaction(s));
    const first = w.read();
    w.advance(121);
    const second = w.read();
    go();
    expect(await second).toEqual(await first);
    expect(w.calls.filter(c => c.startsWith("signatures"))).toHaveLength(2);
  });

  it("reads each transaction once, and hiding the creation costs more in fees than the rent", async () => {
    const w = await world();
    w.create(w.payer, w.yes, w.no);
    for (let i = 0; i < 25; i++) w.trade(w.payer, w.yes, w.no);
    expect((await w.read()).refundLamports).toBe(2n * RENT);
    const looked = w.calls.filter(c => c.startsWith("sig") && !c.startsWith("signatures"));
    expect(new Set(looked).size).toBe(looked.length);
    expect(BigInt(MAX_LOOKUPS) * 5_000n).toBeGreaterThan(2n * 2_039_280n); // the older, higher rent
  });
});
