import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { attributedVolume, recapFor, type History } from "./history.ts";
import { buildSignInMessage, verifyWalletSignature } from "./siws.ts";
import type { Account, AlertPrefs, Attribution, PriceAlert, Referral, Store } from "./store.ts";

const DAY = 86_400_000;
const SESSION_MS = 30 * DAY;
const CHALLENGE_MS = 5 * 60_000;
const MAX_PRICE_ALERTS = 20;
export const COOKIE = "fs_session";
export const REFERRAL_COOKIE = "fs_referral";

/** Checks a Privy access token with Privy's server SDK and returns the user and their one embedded Solana wallet. */
export type PrivyVerifier = (accessToken: string) => Promise<{ userId: string; address: string }>;

export type AccountServiceDeps = {
  store: Store;
  domain: string;
  secret: string;
  now?: () => number;
  history?: () => Promise<History>;
  nonce?: () => string;
  privy?: PrivyVerifier;
  /** Set false on plain-http localhost. */
  secureCookie?: boolean;
  /** Parent domain for the session cookie (e.g. example.com), so the Slate service's order proxy sees it too. */
  cookieDomain?: string;
  /** OFAC SDN screen for a wallet address. Absent: nobody is flagged. */
  sanctioned?: (address: string) => boolean;
};

export type SignedIn = { account: Account; setCookie: string };

export class AccountService {
  private challenges = new Map<string, { address: string; expiresAt: number }>();
  private d: AccountServiceDeps;
  private now: () => number;
  constructor(d: AccountServiceDeps) {
    this.d = d;
    this.now = d.now ?? Date.now;
  }

  challenge(address: string) {
    const nonce = (this.d.nonce ?? (() => randomBytes(12).toString("hex")))();
    const issued = this.now();
    this.challenges.set(nonce, { address, expiresAt: issued + CHALLENGE_MS });
    const fields = {
      domain: this.d.domain,
      address,
      nonce,
      issuedAt: new Date(issued).toISOString(),
      expiresAt: new Date(issued + CHALLENGE_MS).toISOString(),
    };
    return { nonce, message: buildSignInMessage(fields), fields };
  }

  async signInWithWallet(a: { address: string; message: string; signature: string; country: string; referralCookie?: string }): Promise<SignedIn> {
    // A signIn wallet formats the text itself, so match on the header and the nonce line, not the whole text.
    const nonce = /^Nonce: (.+)$/m.exec(a.message)?.[1];
    const ch = nonce ? this.challenges.get(nonce) : undefined;
    const header = `${this.d.domain} wants you to sign in with your Solana account:\n${a.address}\n`;
    if (!nonce || !ch || ch.address !== a.address || ch.expiresAt < this.now() || !a.message.startsWith(header))
      throw new Error("Unknown or expired challenge");
    this.challenges.delete(nonce); // single use, even if the signature then fails
    const ok = verifyWalletSignature(a.address, new TextEncoder().encode(a.message), Buffer.from(a.signature, "base64"));
    if (!ok) throw new Error("Bad signature");
    const found = Object.values(this.d.store.data.accounts).find(x => x.wallet === a.address);
    return this.open(found ?? this.create(a.address), a.referralCookie);
  }

  async signInWithPrivy(a: { accessToken: string; country: string; referralCookie?: string }): Promise<SignedIn> {
    if (!this.d.privy) throw new Error("Email sign-in is not configured");
    let who: { userId: string; address: string };
    try {
      who = await this.d.privy(a.accessToken);
    } catch {
      throw new Error("Invalid token");
    }
    const accounts = Object.values(this.d.store.data.accounts);
    const found = accounts.find(x => x.privyUserId === who.userId);
    if (found && found.wallet !== who.address) throw new Error("One wallet per Trader");
    if (found) return this.open(found, a.referralCookie);
    return this.open(this.create(who.address, who.userId), a.referralCookie);
  }

  /** Reads the cookie, and if valid pushes the session another 30 days. */
  session(cookie: string | undefined): (SignedIn & { account: Account }) | null {
    const sid = this.unsign(cookie);
    if (!sid) return null;
    const s = this.d.store.data.sessions[sid];
    const account = s && this.d.store.data.accounts[s.accountId];
    if (!s || !account || s.expiresAt < this.now()) return null;
    s.expiresAt = this.now() + SESSION_MS;
    this.d.store.save();
    return { account, setCookie: this.cookieFor(sid) };
  }

  signOut(cookie: string | undefined): string {
    const sid = this.unsign(cookie);
    if (sid) {
      delete this.d.store.data.sessions[sid];
      this.d.store.save();
    }
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${this.domain()}${this.secure()}`;
  }

  mergeFollows(accountId: string, local: string[]): string[] {
    const acc = this.d.store.data.accounts[accountId];
    if (!acc) throw new Error("No account");
    acc.follows = [...new Set([...acc.follows, ...local])];
    this.d.store.save();
    return acc.follows;
  }

  /** The Trader's own edit (a Follow or an unfollow) replaces the list. */
  setFollows(accountId: string, follows: string[]): string[] {
    const acc = this.d.store.data.accounts[accountId];
    if (!acc) throw new Error("No account");
    acc.follows = [...new Set(follows)];
    this.d.store.save();
    return acc.follows;
  }

  acknowledge(accountId: string, kind: "stream" | "game", country: string): { recorded: boolean } {
    const acc = this.d.store.data.accounts[accountId];
    if (!acc) throw new Error("No account");
    const acks = this.d.store.data.acks;
    if (acks.some(x => x.wallet === acc.wallet && x.kind === kind)) return { recorded: false };
    acks.push({ wallet: acc.wallet, kind, at: this.now(), country });
    this.d.store.save();
    return { recorded: true };
  }

  acksFor(accountId: string): { stream: boolean; game: boolean } {
    const acc = this.d.store.data.accounts[accountId];
    const has = (k: string) => !!acc && this.d.store.data.acks.some(x => x.wallet === acc.wallet && x.kind === k);
    return { stream: has("stream"), game: has("game") };
  }

  alerts(accountId: string): AlertPrefs {
    const acc = this.d.store.data.accounts[accountId];
    if (!acc) throw new Error("No account");
    return acc.alerts ?? { settle: false, prices: [] };
  }

  /** Replaces the Trader's alert settings. Refuses a malformed rule instead of storing half of it. */
  setAlerts(accountId: string, input: unknown): AlertPrefs {
    const acc = this.d.store.data.accounts[accountId];
    if (!acc) throw new Error("No account");
    const o = (input ?? {}) as { settle?: unknown; prices?: unknown };
    const raw = Array.isArray(o.prices) ? o.prices : [];
    if (raw.length > MAX_PRICE_ALERTS) throw new Error(`At most ${MAX_PRICE_ALERTS} price alerts`);
    const prices = raw.map((r): PriceAlert => {
      const x = r as Record<string, unknown>;
      if (typeof x.id !== "string" || typeof x.targetId !== "string" || (x.kind !== "game" && x.kind !== "market")) throw new Error("Bad price alert");
      if (typeof x.cents !== "number" || !Number.isInteger(x.cents) || x.cents < 1 || x.cents > 99) throw new Error("Price must be whole cents from 1 to 99");
      if (x.dir !== "above" && x.dir !== "below") throw new Error("Unknown direction");
      const rule: PriceAlert = { id: x.id, kind: x.kind, targetId: x.targetId, cents: x.cents, dir: x.dir };
      if (x.kind === "game") {
        if (x.result !== "home" && x.result !== "draw" && x.result !== "away") throw new Error("Pick a result");
        rule.result = x.result;
      } else {
        if (x.side !== "YES" && x.side !== "NO") throw new Error("Pick a side");
        rule.side = x.side;
      }
      return rule;
    });
    acc.alerts = { settle: o.settle === true, prices };
    this.d.store.save();
    return acc.alerts;
  }

  private create(wallet: string, privyUserId?: string): Account {
    const acc: Account = { id: randomUUID(), wallet, privyUserId, follows: [], createdAt: this.now() };
    this.d.store.data.accounts[acc.id] = acc;
    return acc;
  }

  /** What the order proxy needs to know about a signed-in Trader. */
  eligibility(accountId: string): { wallet: string; via: "email" | "wallet"; ofac: boolean; gameAck: boolean } {
    const acc = this.d.store.data.accounts[accountId];
    if (!acc) throw new Error("No account");
    return { wallet: acc.wallet, via: acc.privyUserId ? "email" : "wallet", ofac: acc.ofac === true, gameAck: this.acksFor(accountId).game };
  }

  private async history(): Promise<History | null> {
    return this.d.history ? this.d.history().catch(() => null) : null;
  }

  async recap(wallet: string) {
    return recapFor(await this.history(), wallet, this.now());
  }

  async shareRecap(wallet: string, date: unknown) {
    const result = await this.recap(wallet);
    if (result.status !== "ready" || result.recap.date !== date) return null;
    const id = `${result.recap.date}.${randomBytes(24).toString("hex")}`;
    this.d.store.data.sharedRecaps[id] = result.recap;
    this.d.store.save();
    return { id, recap: result.recap };
  }

  sharedRecap(id: string) {
    return this.d.store.data.sharedRecaps[id];
  }

  async streamerAttribution(wallet: string) {
    const touches = new Map(
      Object.entries(this.d.store.data.attributions)
        .filter(([, touch]) => touch.streamer === wallet)
        .map(([trader, touch]) => [trader, touch.touchedAt]),
    );
    return { traders: touches.size, volume: attributedVolume(await this.history(), touches, this.now()) };
  }

  attributionForWallet(wallet: string): Attribution | null {
    const attributions = this.d.store.data.attributions;
    return Object.hasOwn(attributions, wallet) ? attributions[wallet] : null;
  }

  /** Preserve the original expiry on subsequent visits. Only the account service can mint this cookie. */
  referralCookie(referral: Referral, previous?: string): string | undefined {
    if (this.readReferral(previous)) return;
    const value = Buffer.from(JSON.stringify({ ...referral, touchedAt: this.now() })).toString("base64url");
    return `${REFERRAL_COOKIE}=${value}.${this.mac(`referral:${value}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${this.secure()}`;
  }

  private readReferral(cookie: string | undefined): Attribution | null {
    const match = /^fs_referral=([\w-]{1,512})\.([\w-]{43})$/.exec(cookie ?? "");
    if (!match) return null;
    const [, value, mac] = match;
    if (!timingSafeEqual(Buffer.from(this.mac(`referral:${value}`)), Buffer.from(mac))) return null;
    const touch: Attribution = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const age = this.now() - touch.touchedAt;
    return age >= 0 && age < SESSION_MS ? touch : null;
  }

  private open(account: Account, referralCookie?: string): SignedIn {
    const touch = this.readReferral(referralCookie);
    if (touch && !this.attributionForWallet(account.wallet)) {
      this.d.store.data.attributions = { ...this.d.store.data.attributions, [account.wallet]: touch };
    }
    // Screened silently at every sign-in; a hit never blocks sign-in, it only closes Games.
    account.ofac = this.d.sanctioned?.(account.wallet) === true;
    const sid = randomBytes(24).toString("hex");
    this.d.store.data.sessions[sid] = { accountId: account.id, expiresAt: this.now() + SESSION_MS };
    this.d.store.save();
    return { account, setCookie: this.cookieFor(sid) };
  }

  private mac = (sid: string) => createHmac("sha256", this.d.secret).update(sid).digest("base64url");
  private cookieFor = (sid: string) =>
    `${COOKIE}=${sid}.${this.mac(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${this.domain()}${this.secure()}`;
  private domain = () => (this.d.cookieDomain ? `; Domain=${this.d.cookieDomain}` : "");
  private secure = () => (this.d.secureCookie === false ? "" : "; Secure");
  private unsign(cookie: string | undefined): string | null {
    const raw = cookie?.startsWith(`${COOKIE}=`) ? cookie.slice(COOKIE.length + 1) : undefined;
    const [sid, mac] = raw?.split(".") ?? [];
    if (!sid || !mac) return null;
    const want = Buffer.from(this.mac(sid));
    const got = Buffer.from(mac);
    return want.length === got.length && timingSafeEqual(want, got) ? sid : null;
  }
}
