/**
 * The chain hub: the Slate service's one subscription per program (Jupiter's Prediction program for Positions and
 * MarketResults, the Predict markets program, the Readings program), fanned out to browsers on the same SSE stream.
 * A browser opens one connection and no chain socket. Position changes go only to the connected Trader who owns
 * them; market, Reading and MarketResult changes go to everyone. The hub never calls Jupiter, so Jupiter's load
 * does not depend on how many people watch.
 */

export type AccountUpdate = { pubkey: string; data: Uint8Array; slot: number };
export type FeedHandlers = { onAccount: (u: AccountUpdate) => void; onReady?: () => void; onDown: (e?: unknown) => void };
/** A `programSubscribe` source at `confirmed`. Returns the unsubscribe. */
export type ChainFeed = { subscribe(program: string, h: FeedHandlers): () => void };

export type ChainClient = { wallet?: string; send: (message: string) => void };

export type ChainHubOptions = {
  feed: ChainFeed | undefined;
  programs: { positions: string; markets: string; readings: string };
  /** The owner's public key (base58) stored in a Jupiter Position account's data, or null if it is not one. */
  ownerOf: (data: Uint8Array) => string | null;
  /** Run `fn` after a back-off. Defaults to setTimeout with 2 s. */
  retry?: (fn: () => void) => void;
};

/** Anchor discriminator of Jupiter's `MarketResult` account (same bytes the browser decodes). */
const MARKET_RESULT = [0xe4, 0x74, 0xc0, 0xea, 0x7d, 0x36, 0x45, 0x8e];

const b64 = (d: Uint8Array) => Buffer.from(d.buffer, d.byteOffset, d.byteLength).toString("base64");
const sse = (event: string, body: unknown) => `event: ${event}\ndata: ${JSON.stringify(body)}\n\n`;

const KINDS = ["positions", "markets", "readings"] as const;
type Kind = (typeof KINDS)[number];

export class ChainHub {
  private readonly o: ChainHubOptions;
  private readonly clients = new Set<ChainClient>();
  private readonly byWallet = new Map<string, Set<ChainClient>>();
  private readonly unsub = new Map<Kind, () => void>();
  private readonly down = new Set<Kind>(KINDS);
  private stopped = false;

  constructor(o: ChainHubOptions) {
    this.o = o;
  }

  /** True while every program's subscription is live. With no feed configured it is never up. */
  get up(): boolean {
    return !!this.o.feed && this.down.size === 0 && !this.stopped;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  start(): void {
    if (!this.o.feed) return;
    for (const k of KINDS) this.open(k);
  }

  stop(): void {
    this.stopped = true;
    for (const u of this.unsub.values()) u();
    this.unsub.clear();
  }

  addClient(c: ChainClient): () => void {
    this.clients.add(c);
    if (c.wallet) {
      const set = this.byWallet.get(c.wallet) ?? new Set();
      set.add(c);
      this.byWallet.set(c.wallet, set);
    }
    c.send(sse("chain", { up: this.up }));
    return () => {
      this.clients.delete(c);
      if (c.wallet) {
        const set = this.byWallet.get(c.wallet);
        set?.delete(c);
        if (set?.size === 0) this.byWallet.delete(c.wallet);
      }
    };
  }

  private open(kind: Kind): void {
    let active = true;
    const ready = () => {
      if (active && this.down.delete(kind) && this.up) this.broadcast(sse("chain", { up: true }));
    };
    const handlers: FeedHandlers = {
      onReady: ready,
      onAccount: u => {
        if (!active) return;
        ready();
        this.route(kind, u);
      },
      onDown: () => {
        if (!active) return;
        active = false;
        this.dropped(kind);
      },
    };
    this.unsub.get(kind)?.();
    try {
      const stop = this.o.feed!.subscribe(this.o.programs[kind], handlers);
      this.unsub.set(kind, () => {
        active = false;
        stop();
      });
    } catch {
      handlers.onDown();
    }
  }

  private dropped(kind: Kind): void {
    if (this.stopped) return;
    const wasUp = this.up;
    this.down.add(kind);
    if (wasUp) this.broadcast(sse("chain", { up: false }));
    const retry = this.o.retry ?? (fn => void setTimeout(fn, 2000).unref());
    retry(() => !this.stopped && this.open(kind));
  }

  private route(kind: Kind, u: AccountUpdate): void {
    const body = () => ({ pubkey: u.pubkey, slot: u.slot, data: b64(u.data) });
    if (kind === "markets") return this.broadcast(sse("market", body()));
    if (kind === "readings") return this.broadcast(sse("reading", body()));
    if (MARKET_RESULT.every((b, i) => u.data[i] === b)) return this.broadcast(sse("result", body()));
    const owner = this.o.ownerOf(u.data);
    const to = owner ? this.byWallet.get(owner) : undefined;
    if (!to) return; // nobody connected owns it
    const msg = sse("position", body());
    for (const c of to) c.send(msg);
  }

  private broadcast(msg: string): void {
    for (const c of this.clients) c.send(msg);
  }
}
