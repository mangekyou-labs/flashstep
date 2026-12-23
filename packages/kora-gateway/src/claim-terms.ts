/**
 * What a claim gives back to the sponsor: the rent it paid for the Trader's YES and NO accounts, which Predict's claim
 * would otherwise leave with the Trader.
 *
 * Who paid is read from the chain: the transaction that created the account names its fee payer, and the sponsor pays
 * for an account only in transactions this gateway vetted. The gateway keeps no record of its own, because a
 * transaction it co-signed may never land, and because the chain also covers restarts and accounts opened earlier.
 * If the history does not say who paid, the rent stays with the Trader.
 */
import type { Address } from "@solana/kit";
import { type ClaimTerms, noMintPda, type OutcomeSide, TOKEN_PROGRAM, tokenAta, yesMintPda } from "@flashstep/predict-client";

/** One landed transaction, as far as it touched an account's lamports and whether it was a token account. */
export type SeenTransaction = {
  feePayer: Address;
  accounts: { address: Address; before: bigint; after: bigint; wasToken: boolean; isToken: boolean }[];
};

export type ClaimChain = {
  getAccount(a: Address): Promise<{ owner: Address; lamports: bigint } | null>;
  /** Lamports an account of this size must hold. */
  rentFor(size: number): Promise<bigint>;
  /** Signatures of the successful transactions that named this account, newest first, at most `MAX_LOOKUPS`. */
  signatures(a: Address): Promise<string[]>;
  /** `null` if the RPC no longer has it. */
  transaction(signature: string): Promise<SeenTransaction | null>;
};

/**
 * How far back to look, which is one page of signatures. A Trader could bury the creation under newer transactions, but
 * this many cost more in network fees than the rent they would keep.
 */
export const MAX_LOOKUPS = 1_000;
const LOOKUPS_AT_ONCE = 5;
const TOKEN_ACCOUNT_BYTES = 165;
/** Long enough that the terms a Trader is given still hold when their signed claim comes back. */
const TERMS_TTL_SECS = 120;

const none = () => null;

export function claimTermsReader(c: { payer: Address; chain: ClaimChain; now: () => number; log?: (e: Record<string, unknown>) => void }) {
  const cache = new Map<string, { at: number; terms: Promise<ClaimTerms> }>();

  /** What the sponsor paid to create this account as it is now, or `null` if the history does not say. */
  async function sponsorPaid(account: Address, transaction: ClaimChain["transaction"]): Promise<bigint | null> {
    const signatures = await c.chain.signatures(account);
    for (let i = 0; i < signatures.length; i += LOOKUPS_AT_ONCE) {
      for (const tx of await Promise.all(signatures.slice(i, i + LOOKUPS_AT_ONCE).map(transaction))) {
        if (!tx) return null; // it might be the creation
        const seen = tx.accounts.find(a => a.address === account);
        if (seen?.isToken && !seen.wasToken) return tx.feePayer === c.payer ? seen.after - seen.before : 0n;
      }
    }
    return null;
  }

  async function read(trader: Address, market: Address): Promise<ClaimTerms> {
    const sides = await Promise.all(([["yes", yesMintPda], ["no", noMintPda]] as const).map(async ([side, mint]) => ({ side, ata: await tokenAta(trader, await mint(market)) })));
    const accounts = await Promise.all(sides.map(s => c.chain.getAccount(s.ata))).catch(none);
    if (!accounts) throw new Error("the Trader's accounts could not be read, try again");
    const exists = accounts.map(a => a?.owner === TOKEN_PROGRAM);
    if (!exists.includes(true)) throw new Error("the Trader has no shares here, so there is nothing to claim");
    const rent = exists.includes(false) ? await c.chain.rentFor(TOKEN_ACCOUNT_BYTES).catch(none) : 0n;
    if (rent === null) throw new Error("the Trader's accounts could not be read, try again");

    const lookups = new Map<string, Promise<SeenTransaction | null>>(); // one buy usually creates both accounts
    const transaction = (signature: string) => {
      const found = lookups.get(signature) ?? c.chain.transaction(signature);
      lookups.set(signature, found);
      return found;
    };
    const missing: OutcomeSide[] = [];
    let refundLamports = 0n;
    for (const [i, { side, ata }] of sides.entries()) {
      const held = accounts[i]?.lamports ?? 0n;
      if (!exists[i]) {
        // This claim creates it, and the sponsor tops it up to the rent.
        missing.push(side);
        refundLamports += rent > held ? rent - held : 0n;
        continue;
      }
      const paid = await sponsorPaid(ata, transaction).catch(none);
      if (paid === null) c.log?.({ rent: "payer unknown", account: ata, leftWithTrader: String(held) });
      refundLamports += paid === null ? 0n : paid < held ? paid : held;
    }
    return { missing, refundLamports };
  }

  /** Throws, in words fit for the Trader, if there is nothing to claim or the accounts cannot be read. */
  return (trader: Address, market: Address): Promise<ClaimTerms> => {
    const now = c.now();
    for (const [key, entry] of cache) if (now - entry.at > TERMS_TTL_SECS) cache.delete(key);
    const key = `${trader}:${market}`;
    const cached = cache.get(key);
    if (cached) return cached.terms;
    const terms = read(trader, market);
    cache.set(key, { at: now, terms });
    terms.catch(() => cache.delete(key));
    return terms;
  };
}
