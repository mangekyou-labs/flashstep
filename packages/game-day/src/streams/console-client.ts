import type { BroadcastMarket, BroadcastStream } from "./broadcast";

/** Browser side of the Streamer console. Every write is a message the Streamer's wallet signs; the Crank checks it (packages/crank-service/src/streams.ts). */

export type OpenChoice = "updown-5" | "updown-15" | "pair-20" | "pair-50";
const HEADER = "Game day Streamer console";

export const buildOpenMessage = (f: { streamId: string; choice: OpenChoice; nonce: string; issuedAt: number }): string =>
  [HEADER, `Open: ${f.choice}`, `Stream: ${f.streamId}`, `Nonce: ${f.nonce}`, `Issued At: ${f.issuedAt}`].join("\n");

export const buildRegisterMessage = (f: { platformUrl: string; mint: string; coin: string; nonce: string; issuedAt: number }): string =>
  [HEADER, "Register a Stream", `URL: ${f.platformUrl}`, `Coin: ${f.mint}`, `Ticker: ${f.coin}`, `Nonce: ${f.nonce}`, `Issued At: ${f.issuedAt}`].join("\n");

export type MessageSigner = { address: string; signMessage(message: Uint8Array): Promise<Uint8Array> };

type CatalogEntry = { id: string; mint: string; coin?: string; ended: boolean; markets?: BroadcastMarket[]; openMarkets?: { choice: OpenChoice; endPinnedAt: number }[] };
/** A Stream someone registered with their wallet. Only a verified one is shown to Traders. */
export type RegisteredStream = CatalogEntry & { synthetic?: undefined; platform: string; platformUrl: string; streamer: string; verified: boolean; code?: string };
/** The operator's rehearsal entry. It is never verified, and nobody owns it. */
export type SyntheticStream = CatalogEntry & { synthetic: true; verified: false };
export type ConsoleStream = RegisteredStream | SyntheticStream;
/** The Streams this wallet registered. A synthetic entry is nobody's. */
export const streamsOwnedBy = (streams: ConsoleStream[], wallet: string | undefined): RegisteredStream[] =>
  streams.filter(s => !s.synthetic).filter(s => s.streamer === wallet);
/** `syntheticMarkets`: the account of every synthetic market, listed or not. No verified Stream may show one. */
export type StreamCatalog = { streams: ConsoleStream[]; syntheticMarkets: string[] };
export type RegisterResult = { registered: true; stream: RegisteredStream & { code: string } } | { registered: false; reason: string; message: string };
export type VerifyResult = { verified: true; via: "code" | "pumpfun-creator" } | { verified: false; reason: string };
export type ForkLegView = { marketId: string; menu: "UpDown5" | "UpDown15" | "Pair20Low" | "Pair20High" | "Pair50Low" | "Pair50High"; readingId: string };
export type ForkPlanView = { streamId: string; mint: string; startPinnedAt: number; endPinnedAt: number; legs: ForkLegView[] };
export type LegTermsView = { marketId: string; thresholdLamports: string; initialPriceBps: number };
export type PlansResult = { plans: { plan: ForkPlanView; terms: LegTermsView[] | null; reason?: string }[]; feePayer: string; lookupTable: { address: string; addresses: string[] } | null };
export type SubmitResult = { signature: string } | { error: string };
export type OpenResult = { opened: true; choice: OpenChoice; endPinnedAt: number; plan?: ForkPlanView } | { opened: false; reason: string; message: string };

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const randomNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), x => x.toString(16).padStart(2, "0")).join("");

export function createConsoleClient(base: string, o: { fetchFn?: typeof fetch; now?: () => number; nonce?: () => string } = {}) {
  const doFetch = o.fetchFn ?? fetch;
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const nonce = o.nonce ?? randomNonce;
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await doFetch(`${base}${path}`, { method, headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new Error("The Crank can't be reached right now. Try again in a moment.");
    }
    return (await r.json().catch(() => ({}))) as T;
  }
  const signed = async (s: MessageSigner, message: string) => ({ wallet: s.address, message, signature: b64(await s.signMessage(new TextEncoder().encode(message))) });
  const catalog = () => call<Partial<StreamCatalog>>("GET", "/streams")
    .then((r): StreamCatalog => ({ streams: r.streams ?? [], syntheticMarkets: r.syntheticMarkets ?? [] }));
  return {
    register: async (s: MessageSigner, a: { platformUrl: string; mint: string; coin: string }) =>
      call<RegisterResult>("POST", "/streams", await signed(s, buildRegisterMessage({ ...a, nonce: nonce(), issuedAt: now() }))),
    verify: (streamId: string) => call<VerifyResult>("POST", `/streams/${encodeURIComponent(streamId)}/verify`, {}),
    open: async (s: MessageSigner, streamId: string, choice: OpenChoice) => call<OpenResult>("POST", "/open", await signed(s, buildOpenMessage({ streamId, choice, nonce: nonce(), issuedAt: now() }))),
    /** Fork path: the plans the Crank made for this Stream, with each pair's terms and Kora's fee payer. */
    plans: (streamId: string) => call<PlansResult>("GET", `/plan/${encodeURIComponent(streamId)}`),
    /** Fork path: hand the Streamer-signed transaction to the Crank, which vets it and has Kora pay and send it. */
    submitOpening: (wallet: string, transaction: string) => call<SubmitResult>("POST", "/kora/submit", { wallet, transaction }),
    catalog,
    streams: () => catalog().then(r => r.streams),
    /** One market by id, which the service answers even when `/streams` does not list it. */
    market: (marketId: string) => call<Partial<BroadcastStream>>("GET", `/market/${marketId}`).then(r => r.markets ? r as BroadcastStream : null),
  };
}
export type ConsoleClient = ReturnType<typeof createConsoleClient>;
