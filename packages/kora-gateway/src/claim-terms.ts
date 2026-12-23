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
 * How far back to look, which is one page of signatures. Burying one market's accounts under this many newer
 * transactions costs more in network fees than the rent. Burying many accounts at once can cost less, but emptying and
 * closing the account is far cheaper still, and nothing here can stop that. The gateway's budgets bound both.
 */
export const MAX_LOOKUPS = 1_000;
const LOOKUPS_AT_ONCE = 5;
const TOKEN_ACCOUNT_BYTES = 165;
/** Long enough that the terms a Trader is given still hold when their signed claim comes back. */
const TERMS_TTL_SECS = 120;

const none = () => null;

export function claimTermsReader(c: { payer: Address; chain: ClaimChain; now: () => number; log?: (e: Record<string, unknown>) => void }) {
  const cache = new Map<string, { at: number; terms: Promise<ClaimTerms> }>();
  /** Up to which transaction each account's history was read, and what it said, so asking again looks up only newer ones. */
  const readUpTo = new Map<Address, { signature: string; paid: bigint | null }>();

  /** What the sponsor paid to create this account as it is now, or `null` if the history does not say. */
  async function sponsorPaid(account: Address, transaction: ClaimChain["transaction"]): Promise<bigint | null> {
    const found = await c.chain.signatures(account);
    const known = readUpTo.get(account);
    const seenBefore = known ? found.indexOf(known.signature) : -1;
    const signatures = seenBefore < 0 ? found : found.slice(0, seenBefore);
    const settle = (paid: bigint | null) => {
      if (found.length) readUpTo.set(account, { signature: found[0], paid });
      return paid;
    };
    for (let i = 0; i < signatures.length; i += LOOKUPS_AT_ONCE) {
      for (const tx of await Promise.all(signatures.slice(i, i + LOOKUPS_AT_ONCE).map(transaction))) {
        if (!tx) return null; // it might be the creation
        const seen = tx.accounts.find(a => a.address === account);
        if (seen?.isToken && !seen.wasToken) return settle(tx.feePayer === c.payer ? seen.after - seen.before : 0n);
      }
    }
    return settle(known && seenBefore >= 0 ? known.paid : null);
  }

  async function read(trader: Address, market: Address): Promise<ClaimTerms> {
    const sides = await Promise.all(([["yes", yesMintPda], ["no", noMintPda]] as const).map(async ([side, mint]) => ({ side, ata: await tokenAta(trader, await mint(market)) })));
    const found = await Promise.all([trader, ...sides.map(s => s.ata)].map(a => c.chain.getAccount(a))).catch(none);
    if (!found) throw new Error("the Trader's accounts could not be read, try again");
    const [wallet, ...accounts] = found;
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
    let released = 0n; // what the claim credits to the Trader before the refund
    for (const [i, { side, ata }] of sides.entries()) {
      const held = accounts[i]?.lamports ?? 0n;
      released += exists[i] || held > rent ? held : rent;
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
    // A wallet must end empty or with its rent minimum, or the claim fails. Anyone can add a stray lamport to an outcome
    // account, so the refund then leaves a Trader without SOL that minimum.
    const left = (wallet?.lamports ?? 0n) + released - refundLamports;
    if (left > 0n && released > refundLamports) {
      const minimum = await c.chain.rentFor(0).catch(none);
      if (minimum === null) throw new Error("the Trader's accounts could not be read, try again");
      const short = minimum > left ? minimum - left : 0n;
      refundLamports = refundLamports > short ? refundLamports - short : 0n;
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
    const entry = { at: Infinity, terms }; // it ages from when the answer is known: a long history takes a while
    cache.set(key, entry);
    terms.then(() => (entry.at = c.now()), () => cache.delete(key));
    return terms;
  };
}
