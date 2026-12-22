/**
 * Phase 1 Streams and the Streamer console's side of the Crank.
 *
 * A Stream is (platform URL, coin mint, Streamer wallet). It is verified by a one-time code in the title
 * or description, or on Pump.fun when the livestream API's `creatorAddress` is the Streamer's wallet.
 * A curated Streamer signs a request in the console; the Crank checks the signature, the allowlist, the
 * verification and the per-Stream limit, and only then opens a market. The Streamer picks the moment and
 * the menu choice, never a side, a threshold or a price.
 */
import { randomUUID } from "node:crypto";
import { type Address, address, getPublicKeyFromAddress, type SignatureBytes, verifySignature } from "@solana/kit";

export type Platform = "youtube" | "twitch" | "kick" | "pumpfun";

/** The whole menu: Up or down at 5 or 15 min, and the two mirrored pairs (-20%/+20%, -50%/2x). */
export type OpenChoice = "updown-5" | "updown-15" | "pair-20" | "pair-50";
export const OPEN_CHOICES: readonly OpenChoice[] = ["updown-5", "updown-15", "pair-20", "pair-50"];
const kindOf = (c: OpenChoice): "updown" | "pair" => (c.startsWith("updown") ? "updown" : "pair");

export type StreamRecord = {
  id: string;
  platform: Platform;
  platformUrl: string;
  mint: string;
  streamer: string;
  /** The one-time code to put in the stream title or description. */
  code: string;
  verified: boolean;
  verifiedVia?: "code" | "pumpfun-creator";
  ended: boolean;
  /** Ticker shown on markets, e.g. "\$BONKER". */
  coin?: string;
};

/** On the fork path the Streamer signs the opening: the Crank only plans it and samples the Readings. */
export type ForkLeg = { marketId: string; menu: "UpDown5" | "UpDown15" | "Pair20Low" | "Pair20High" | "Pair50Low" | "Pair50High"; readingId: string };
export type ForkPlan = { streamId: string; mint: string; startPinnedAt: number; endPinnedAt: number; legs: ForkLeg[] };

export type OpenerResult = { offered: true; endPinnedAt: number; plan?: ForkPlan } | { offered: false; message: string };
export type OpenedMarket = { choice: OpenChoice; endPinnedAt: number };

export type StreamDeskConfig = {
  allowlist: Set<string>;
  now(): number;
  newCode(): string;
  /** Title and description text of the page at the Stream's URL. */
  fetchStreamText(url: string): Promise<string>;
  /** Pump.fun livestream API `creatorAddress` for the coin, or null if there is none. Undocumented: may throw. */
  pumpCreator(mint: string): Promise<string | null>;
  /** Opens the market (keeper work). It is handed the Stream and the menu choice and nothing else. */
  open(a: { stream: StreamRecord; choice: OpenChoice }): Promise<OpenerResult>;
  /** Seconds a signed request stays fresh. Default 120. */
  freshSecs?: number;
};

export type VerifyResult = { verified: true; via: "code" | "pumpfun-creator" } | { verified: false; reason: string };

export type RequestRefusal =
  | "bad-request"
  | "bad-signature"
  | "not-allowlisted"
  | "unknown-stream"
  | "not-your-stream"
  | "stale"
  | "replayed"
  | "unverified"
  | "stream-ended"
  | "limit"
  | "not-offered"
  | "crank-error";

export type OpenResult = { opened: true; choice: OpenChoice; endPinnedAt: number; plan?: ForkPlan } | { opened: false; reason: RequestRefusal; message: string };

const MESSAGES: Record<Exclude<RequestRefusal, "not-offered" | "crank-error">, string> = {
  "bad-request": "That is not a request the console sends",
  "bad-signature": "The signature does not match the wallet",
  "not-allowlisted": "This wallet is not on the Streamer allowlist",
  "unknown-stream": "No such Stream",
  "not-your-stream": "This Stream belongs to another Streamer",
  stale: "The request is too old. Sign a new one",
  replayed: "That request was already used",
  unverified: "This Stream is not verified yet",
  "stream-ended": "This Stream has ended",
  limit: "This Stream already has that kind of market open",
};

const HEADER = "Game day Streamer console";

/** The text the Streamer's wallet signs. One line per field so nothing hides in it. */
export const buildOpenMessage = (f: { streamId: string; choice: OpenChoice; nonce: string; issuedAt: number }): string =>
  [HEADER, `Open: ${f.choice}`, `Stream: ${f.streamId}`, `Nonce: ${f.nonce}`, `Issued At: ${f.issuedAt}`].join("\n");

export function parseOpenMessage(text: string): { streamId: string; choice: OpenChoice; nonce: string; issuedAt: number } | null {
  const lines = text.split("\n");
  if (lines.length !== 5 || lines[0] !== HEADER) return null;
  const field = (line: string, key: string) => (line.startsWith(`${key}: `) ? line.slice(key.length + 2) : null);
  const choice = field(lines[1], "Open");
  const streamId = field(lines[2], "Stream");
  const nonce = field(lines[3], "Nonce");
  const issued = field(lines[4], "Issued At");
  if (choice === null || streamId === null || nonce === null || issued === null) return null;
  if (!(OPEN_CHOICES as readonly string[]).includes(choice)) return null;
  if (!/^[\w-]{1,64}$/.test(nonce) || !/^\d{1,12}$/.test(issued)) return null;
  return { streamId, choice: choice as OpenChoice, nonce, issuedAt: Number(issued) };
}

export const buildRegisterMessage = (f: { platformUrl: string; mint: string; coin: string; nonce: string; issuedAt: number }): string =>
  [HEADER, "Register a Stream", `URL: ${f.platformUrl}`, `Coin: ${f.mint}`, `Ticker: ${f.coin}`, `Nonce: ${f.nonce}`, `Issued At: ${f.issuedAt}`].join("\n");

/** What may stand as a coin's mint and ticker, in a registration and for a synthetic Streamer. */
export const validCoin = (mint: string, coin: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) && /^\$?[\w]{1,16}$/.test(coin);

export function parseRegisterMessage(text: string): { platformUrl: string; mint: string; coin: string; nonce: string; issuedAt: number } | null {
  const lines = text.split("\n");
  if (lines.length !== 7 || lines[0] !== HEADER || lines[1] !== "Register a Stream") return null;
  const get = (i: number, key: string) => (lines[i].startsWith(`${key}: `) ? lines[i].slice(key.length + 2) : null);
  const [platformUrl, mint, coin, nonce, issued] = [get(2, "URL"), get(3, "Coin"), get(4, "Ticker"), get(5, "Nonce"), get(6, "Issued At")];
  if (platformUrl === null || mint === null || coin === null || nonce === null || issued === null) return null;
  if (!validCoin(mint, coin)) return null;
  if (!/^[\w-]{1,64}$/.test(nonce) || !/^\d{1,12}$/.test(issued)) return null;
  return { platformUrl, mint, coin, nonce, issuedAt: Number(issued) };
}

export function platformOf(url: string): Platform {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./, "").replace(/^m\./, "");
  } catch {
    throw new Error("That is not a stream URL");
  }
  if (host === "youtube.com" || host === "youtu.be") return "youtube";
  if (host === "twitch.tv") return "twitch";
  if (host === "kick.com") return "kick";
  if (host === "pump.fun") return "pumpfun";
  throw new Error("Streams run on YouTube, Twitch, Kick or Pump.fun");
}

export async function walletSigned(wallet: string, message: string, signatureB64: string): Promise<boolean> {
  try {
    const sig = Uint8Array.from(Buffer.from(signatureB64, "base64"));
    if (sig.length !== 64) return false;
    const key = await getPublicKeyFromAddress(address(wallet));
    return await verifySignature(key, sig as SignatureBytes, new TextEncoder().encode(message));
  } catch {
    return false;
  }
}

type Slot = { kind: "updown" | "pair"; choice: OpenChoice; endPinnedAt: number; plan?: ForkPlan };

export class StreamDesk {
  readonly #c: StreamDeskConfig;
  readonly #streams = new Map<string, StreamRecord>();
  readonly #slots = new Map<string, Slot[]>();
  readonly #seen = new Set<string>();

  constructor(c: StreamDeskConfig) {
    this.#c = c;
  }

  allow(wallet: string) {
    this.#c.allowlist.add(wallet);
  }

  get(id: string): StreamRecord | undefined {
    return this.#streams.get(id);
  }

  list(): StreamRecord[] {
    return [...this.#streams.values()];
  }

  async register(a: { platformUrl: string; mint: string; streamer: string; coin?: string }): Promise<StreamRecord> {
    if (!this.#c.allowlist.has(a.streamer)) throw new Error("This wallet is not on the Streamer allowlist");
    const stream: StreamRecord = {
      id: `stream-${randomUUID()}`,
      platform: platformOf(a.platformUrl),
      platformUrl: a.platformUrl,
      mint: a.mint,
      streamer: a.streamer,
      code: this.#c.newCode(),
      verified: false,
      ended: false,
      ...(a.coin ? { coin: a.coin } : {}),
    };
    this.#streams.set(stream.id, stream);
    return { ...stream };
  }

  /** Console registration: the Streamer's wallet signs the URL and coin, so nobody registers a Stream in another's name. */
  async registerSigned(r: { wallet: string; message: string; signature: string }): Promise<{ registered: true; stream: StreamRecord } | { registered: false; reason: RequestRefusal; message: string }> {
    const no = (reason: Exclude<RequestRefusal, "not-offered" | "crank-error">) => ({ registered: false as const, reason, message: MESSAGES[reason] });
    const req = parseRegisterMessage(r.message);
    if (!req) return no("bad-request");
    try {
      platformOf(req.platformUrl);
    } catch {
      return no("bad-request");
    }
    if (!(await walletSigned(r.wallet, r.message, r.signature))) return no("bad-signature");
    if (!this.#c.allowlist.has(r.wallet)) return no("not-allowlisted");
    if (Math.abs(this.#c.now() - req.issuedAt) > (this.#c.freshSecs ?? 120)) return no("stale");
    const key = `${r.wallet}:${req.nonce}`;
    if (this.#seen.has(key)) return no("replayed");
    this.#seen.add(key);
    return { registered: true, stream: await this.register({ platformUrl: req.platformUrl, mint: req.mint, streamer: r.wallet, coin: req.coin }) };
  }

  /** Pump.fun creator match first (when it is a Pump.fun Stream and the API answers), the code otherwise. */
  async verify(id: string): Promise<VerifyResult> {
    const s = this.#streams.get(id);
    if (!s) return { verified: false, reason: MESSAGES["unknown-stream"] };
    if (s.verified) return { verified: true, via: s.verifiedVia! };
    const done = (via: "code" | "pumpfun-creator"): VerifyResult => {
      s.verified = true;
      s.verifiedVia = via;
      return { verified: true, via };
    };
    if (s.platform === "pumpfun") {
      const creator = await this.#c.pumpCreator(s.mint).catch(() => null);
      if (creator !== null && creator === s.streamer) return done("pumpfun-creator");
    }
    const text = await this.#c.fetchStreamText(s.platformUrl).catch(() => "");
    if (text.includes(s.code)) return done("code");
    return { verified: false, reason: "The code was not found in the stream title or description" };
  }

  /** The Stream stopped broadcasting. Its markets run on to their end time; no new ones open. */
  streamEnded(id: string) {
    const s = this.#streams.get(id);
    if (s) s.ended = true;
  }

  /** Fork plans of this Stream's markets that have not ended: what the Streamer may sign and Kora may sponsor. */
  forkPlans(id: string): ForkPlan[] {
    const now = this.#c.now();
    return (this.#slots.get(id) ?? []).filter(s => s.endPinnedAt > now && s.plan).map(s => s.plan as ForkPlan);
  }

  /** Every live fork plan of the Streams this wallet owns. */
  forkPlansOf(wallet: string): ForkPlan[] {
    return this.list().filter(s => s.streamer === wallet).flatMap(s => this.forkPlans(s.id));
  }

  /** Markets of this Stream whose end Reading has not passed yet. */
  openMarkets(id: string): OpenedMarket[] {
    const now = this.#c.now();
    return (this.#slots.get(id) ?? []).filter(s => s.endPinnedAt > now).map(s => ({ choice: s.choice, endPinnedAt: s.endPinnedAt }));
  }

  async request(r: { wallet: string; message: string; signature: string }): Promise<OpenResult> {
    const no = (reason: Exclude<RequestRefusal, "not-offered" | "crank-error">): OpenResult => ({ opened: false, reason, message: MESSAGES[reason] });
    const req = parseOpenMessage(r.message);
    if (!req) return no("bad-request");
    if (!(await walletSigned(r.wallet, r.message, r.signature))) return no("bad-signature");

    // From here to the reservation there is no await, so two requests can't both take one slot.
    if (!this.#c.allowlist.has(r.wallet)) return no("not-allowlisted");
    const stream = this.#streams.get(req.streamId);
    if (!stream) return no("unknown-stream");
    if (stream.streamer !== r.wallet) return no("not-your-stream");
    const now = this.#c.now();
    if (Math.abs(now - req.issuedAt) > (this.#c.freshSecs ?? 120)) return no("stale");
    const key = `${r.wallet}:${req.nonce}`;
    if (this.#seen.has(key)) return no("replayed");
    this.#seen.add(key);
    if (!stream.verified) return no("unverified");
    if (stream.ended) return no("stream-ended");
    const kind = kindOf(req.choice);
    const slots = this.#slots.get(stream.id) ?? [];
    if (slots.some(s => s.kind === kind && s.endPinnedAt > now)) return no("limit");
    const slot: Slot = { kind, choice: req.choice, endPinnedAt: Number.POSITIVE_INFINITY };
    slots.push(slot);
    this.#slots.set(stream.id, slots);
    const release = () => void slots.splice(slots.indexOf(slot), 1);

    let out: OpenerResult;
    try {
      out = await this.#c.open({ stream: { ...stream }, choice: req.choice });
    } catch (e) {
      release();
      return { opened: false, reason: "crank-error", message: `The Crank could not open it: ${(e as Error).message}` };
    }
    if (!out.offered) {
      release();
      return { opened: false, reason: "not-offered", message: out.message };
    }
    slot.endPinnedAt = out.endPinnedAt;
    slot.plan = out.plan;
    return { opened: true, choice: req.choice, endPinnedAt: out.endPinnedAt, ...(out.plan ? { plan: out.plan } : {}) };
  }
}

export type { Address };
