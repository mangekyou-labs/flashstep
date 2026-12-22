/** A synthetic Streamer: the operator's rehearsal markets, projected from `/streams` and `/market/:id` (ticket 29). */
import { address, getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { FORK_PROGRAM, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { describe, expect, it } from "vitest";
import type { ChainUpdate } from "~/slate/client";
import { type BroadcastMarket, type BroadcastState, shownMarkets } from "./broadcast";
import type { ConsoleStream } from "./console-client";
import { attachSharedMarket, projectLiveStreams } from "./live";
import { buildScreen, initialUi, sceneSnapshot } from "~/screen-model";
import { withPredictHoldings } from "./predict-live";
import { unlistedHeldMarkets, withRestored } from "./restored";

const mint = address("So11111111111111111111111111111111111111112");
const key = getAddressEncoder();
const SYNTHETIC_ID = `synthetic-${mint}`;

function marketAccount(pubkey: string, id: bigint, size = 379, winner = 0, name = "$COIN higher in 5 minutes?"): ChainUpdate {
  const data = new Uint8Array(size);
  const view = new DataView(data.buffer);
  data.set([219, 190, 213, 55, 0, 227, 198, 154]);
  data.set(new TextEncoder().encode(name), 315);
  view.setBigUint64(40, id, true);
  view.setBigInt64(184, 1500n, true);
  view.setBigUint64(192, 10n, true);
  view.setBigUint64(208, 100n, true);
  view.setBigUint64(224, 100n, true);
  data.fill(Number(id), 80, 112); // YES mint
  data.fill(Number(id) + 100, 112, 144); // NO mint
  data[312] = winner ? 1 : 0;
  data[313] = winner;
  return { kind: "market", pubkey, slot: 10, data: Buffer.from(data).toString("base64") };
}
const entry = (account: string, id: string, program: string = PREDICT_PROGRAM): BroadcastMarket =>
  ({ id, account, program, coin: "$COIN", windowMin: 5, opensAt: 1200, closesAt: 1500, mint, readingMarket: mint, endPinnedAt: 1530 });

const verified = (markets: BroadcastMarket[] = []): ConsoleStream =>
  ({ id: "real", platform: "twitch", platformUrl: "https://twitch.tv/real", streamer: "wallet", mint, coin: "$COIN", verified: true, ended: false, markets });
const synthetic = (markets: BroadcastMarket[] = []): ConsoleStream =>
  ({ id: SYNTHETIC_ID, synthetic: true, verified: false, ended: false, mint, coin: "$COIN", openMarkets: [], markets });

const project = (catalog: ConsoleStream[], ...accounts: ChainUpdate[]) =>
  projectLiveStreams(catalog, Object.fromEntries(accounts.map(a => [a.pubkey, a])), {}, 1400, "example.com").streams;
const marketsOf = (streams: ReturnType<typeof project>, id: string) => streams.find(s => s.id === id)?.markets.map(m => m.id);

describe("a synthetic entry in the catalog", () => {
  it("shows with its markets and carries no platform, Streamer, viewers, player or holdings", () => {
    const [stream] = project([synthetic([entry("rehearsal", "1")])], marketAccount("rehearsal", 1n));
    expect(Object.keys(stream).sort()).toEqual(["coin", "id", "markets", "synthetic"]);
    expect(stream).toMatchObject({ id: SYNTHETIC_ID, synthetic: true, coin: "$COIN", markets: [{ id: "rehearsal", chance: 50 }] });
  });

  it("lists a market that is not on chain yet as waiting to open", () => {
    expect(project([synthetic([entry("rehearsal", "1")])])[0].markets).toMatchObject([{ id: "rehearsal", waitingForOpen: true }]);
  });

  it.each(["before", "after"])("and a verified Stream on the same coin keep their own markets when listed %s it", order => {
    const catalog = [synthetic([entry("rehearsal", "1")]), verified([entry("live", "2")])];
    const streams = project(order === "before" ? catalog.reverse() : catalog, marketAccount("rehearsal", 1n), marketAccount("live", 2n));
    expect(marketsOf(streams, "real")).toEqual(["live"]);
    expect(marketsOf(streams, SYNTHETIC_ID)).toEqual(["rehearsal"]);
    expect(streams[0].id).toBe("real"); // the Streams tab opens on the first one
  });

  it("never attracts a market it does not list, and leaves a verified Stream's match alone", () => {
    const unlisted = marketAccount("unlisted", 3n);
    expect(marketsOf(project([synthetic()], unlisted), SYNTHETIC_ID)).toEqual([]);
    const both = project([synthetic(), verified()], unlisted);
    expect(marketsOf(both, "real")).toEqual(["unlisted"]);
    expect(marketsOf(both, SYNTHETIC_ID)).toEqual([]);
  });

  it("attaches Predict markets only", () => {
    const fork = [synthetic([entry("fork", "4", FORK_PROGRAM)])];
    expect(marketsOf(project(fork), SYNTHETIC_ID)).toEqual([]);
    expect(marketsOf(project(fork, marketAccount("fork", 4n)), SYNTHETIC_ID)).toEqual([]);
    expect(marketsOf(project([synthetic([entry("fork", "4")])], marketAccount("fork", 4n, 600)), SYNTHETIC_ID)).toEqual([]);
  });

  it("leaves an ordinary unverified Stream hidden", () => {
    expect(project([{ ...verified([entry("live", "2")]), verified: false }], marketAccount("live", 2n))).toEqual([]);
  });
});

describe("a shared link to a synthetic market", () => {
  const state = (program: string = PREDICT_PROGRAM): BroadcastState =>
    ({ ...entry("rehearsal", "1", program), title: "Will $COIN be up in 5 min?", resolver: "resolver", yes: 50 });
  const broadcast = { id: SYNTHETIC_ID, synthetic: true as const, markets: [entry("rehearsal", "1")] };

  it("opens as synthetic when the catalog no longer lists it, even if a verified Stream picked it up by coin", () => {
    const feed = project([verified([entry("live", "2")])], marketAccount("rehearsal", 1n), marketAccount("live", 2n));
    expect(marketsOf(feed, "real")).toEqual(["rehearsal", "live"]);
    const streams = attachSharedMarket(feed, broadcast, state(), "example.com");
    expect(marketsOf(streams, "real")).toEqual(["live"]);
    expect(streams.find(s => s.id === SYNTHETIC_ID)).toEqual({ id: SYNTHETIC_ID, synthetic: true, coin: "$COIN", markets: [expect.objectContaining({ id: "rehearsal" })] });
  });

  it("updates the listed entry in place", () => {
    const feed = project([synthetic([entry("rehearsal", "1")])], marketAccount("rehearsal", 1n));
    const streams = attachSharedMarket(feed, broadcast, { ...state(), yes: 61 }, "example.com");
    expect(streams).toHaveLength(1);
    expect(streams[0].markets).toMatchObject([{ id: "rehearsal", chance: 61 }]);
  });

  it("ignores a market from another program", () => {
    expect(attachSharedMarket([], broadcast, state(FORK_PROGRAM), "example.com")).toEqual([]);
  });
});

it("the overlay watches a synthetic entry's Predict markets only", () => {
  const markets = [entry("rehearsal", "1"), entry("fork", "4", FORK_PROGRAM)];
  expect(shownMarkets({ id: SYNTHETIC_ID, synthetic: true, markets })).toEqual([markets[0]]);
  expect(shownMarkets({ id: "real", platform: "twitch", platformUrl: "https://twitch.tv/real", streamer: "wallet", markets })).toEqual(markets);
});

describe("the service's list of synthetic market accounts", () => {
  const only = (catalog: ConsoleStream[], syntheticMarkets: string[] | undefined, ...accounts: ChainUpdate[]) =>
    projectLiveStreams(catalog, Object.fromEntries(accounts.map(a => [a.pubkey, a])), {}, 1400, "example.com", syntheticMarkets).streams;
  const rehearsal = marketAccount("rehearsal", 1n);

  it("keeps a verified Stream from matching one by coin, or by listing, when the synthetic entry is gone", () => {
    expect(marketsOf(only([verified()], ["rehearsal"], rehearsal, marketAccount("live", 2n)), "real")).toEqual(["live"]);
    expect(marketsOf(only([verified([entry("rehearsal", "1")])], ["rehearsal"], rehearsal), "real")).toEqual([]);
    expect(marketsOf(only([verified([entry("rehearsal", "1")])], ["rehearsal"]), "real")).toEqual([]);
  });

  it("still shows it under its synthetic entry", () => {
    const streams = only([verified(), synthetic([entry("rehearsal", "1")])], ["rehearsal"], rehearsal);
    expect(marketsOf(streams, "real")).toEqual([]);
    expect(marketsOf(streams, SYNTHETIC_ID)).toEqual(["rehearsal"]);
  });

  it("changes nothing when an older service leaves it out", () => {
    expect(marketsOf(only([verified()], undefined, rehearsal), "real")).toEqual(["rehearsal"]);
  });
});

describe("a market whose on-chain name says it is a rehearsal", () => {
  const NAME = "Rehearsal: $COIN Up in 15 min";
  const marked = marketAccount("rehearsal", 1n, 379, 0, NAME);
  const only = (catalog: ConsoleStream[], accounts: ChainUpdate[], readings: ChainUpdate[] = []) =>
    projectLiveStreams(catalog, Object.fromEntries(accounts.map(a => [a.pubkey, a])), Object.fromEntries(readings.map(r => [r.pubkey, r])), 1400, "example.com").streams;

  /** A Reading of the coin filed under `market`, so the market matches by mint as well as by ticker. */
  function startReading(market: ChainUpdate): ChainUpdate {
    const data = new Uint8Array(170);
    data.set([211, 174, 42, 75, 49, 201, 134, 113]);
    data.set(key.encode(address(market.pubkey)), 8);
    data.set(key.encode(mint), 40);
    data[112] = 1;
    return { kind: "reading", pubkey: "reading", slot: 10, data: Buffer.from(data).toString("base64") };
  }

  it("never shows under a verified Stream on the same coin when `/streams` is stale or lacks `syntheticMarkets`", () => {
    const account = getAddressDecoder().decode(new Uint8Array(32).fill(7));
    const byMint = marketAccount(account, 1n, 379, 0, NAME);
    expect(only([verified()], [marked])).toMatchObject([{ id: "real", markets: [] }]);
    expect(only([verified()], [byMint], [startReading(byMint)])).toMatchObject([{ id: "real", markets: [] }]);
    // The same coin's ordinary market, listed nowhere, still matches both ways.
    const ordinary = marketAccount(account, 1n, 379, 0, "$COIN Up in 15 min");
    expect(marketsOf(only([verified()], [ordinary]), "real")).toEqual([account]);
    expect(marketsOf(only([verified()], [{ ...ordinary, data: marketAccount(account, 1n, 379, 0, "Other Up in 15 min").data }], [startReading(ordinary)]), "real")).toEqual([account]);
  });

  it("never shows under a verified Stream that lists it, seeded or not", () => {
    const listed = [verified([entry("rehearsal", "1")])];
    expect(marketsOf(only(listed, [marked]), "real")).toEqual([]);
    const bytes = Buffer.from(marked.data, "base64");
    bytes.fill(0, 192, 208); // no liquidity yet
    expect(marketsOf(only(listed, [{ ...marked, data: bytes.toString("base64") }]), "real")).toEqual([]);
  });

  it("shows under its synthetic entry as a 15 min Up or down, with the marker left to the label", () => {
    const listing = { ...entry("rehearsal", "1"), windowMin: undefined };
    const streams = only([verified(), synthetic([listing])], [marked]);
    expect(marketsOf(streams, "real")).toEqual([]);
    expect(streams.find(s => s.id === SYNTHETIC_ID)?.markets).toMatchObject([{ id: "rehearsal", title: "$COIN Up in 15 min", template: "updown", windowMin: 15 }]);
  });

  it("is still found for the Trader who holds it", () => {
    const yesMint = getAddressDecoder().decode(new Uint8Array(32).fill(1));
    expect(unlistedHeldMarkets([verified()], ["rehearsal"], { rehearsal: marked }, new Map([[yesMint as string, 12]]))).toEqual(["1"]);
  });
});

describe("a rehearsal market the Trader holds after the service stops listing it", () => {
  const yesMint = getAddressDecoder().decode(new Uint8Array(32).fill(1));
  const accounts = { rehearsal: marketAccount("rehearsal", 1n, 379, 1), other: marketAccount("other", 5n) };
  const held = new Map([[yesMint as string, 12]]);
  const restored = { id: SYNTHETIC_ID, synthetic: true as const, markets: [entry("rehearsal", "1")] };

  it("is looked up by id, unless it is listed or not held", () => {
    const synthetics = ["rehearsal", "other"];
    expect(unlistedHeldMarkets([verified()], synthetics, accounts, held)).toEqual(["1"]);
    expect(unlistedHeldMarkets([synthetic([entry("rehearsal", "1")])], synthetics, accounts, held)).toEqual([]);
    expect(unlistedHeldMarkets([verified()], synthetics, accounts, new Map())).toEqual([]);
    expect(unlistedHeldMarkets([verified()], [], accounts, held)).toEqual([]);
  });

  it("can be claimed from the Positions tab, labelled, and stays off the verified Stream", () => {
    const catalog = withRestored([verified()], [restored]);
    const { streams } = projectLiveStreams(catalog, accounts, {}, 1600, "example.com", ["rehearsal", "other"]);
    expect(marketsOf(streams, "real")).toEqual([]);
    const view = buildScreen({ ...sceneSnapshot("live"), slate: [], positions: [], liveDemoTrades: "configured", now: 1600, streams: withPredictHoldings(streams, held) }, initialUi({ tab: "positions" }));
    expect(view).toMatchObject({ positions: { claim: [{ sub: expect.stringContaining("Rehearsal market"), action: { label: "Claim", intent: { type: "claim-market", marketId: "rehearsal" } } }] } });
  });

  it("can be claimed through its shared link, labelled", () => {
    const { streams } = projectLiveStreams([verified()], accounts, {}, 1600, "example.com", ["rehearsal", "other"]);
    const market: BroadcastState = { ...entry("rehearsal", "1"), title: "Will $COIN be up in 5 min?", resolver: "resolver", yes: null, outcome: "yes", outcomeMints: { YES: yesMint, NO: "no" } };
    const shared = withPredictHoldings(attachSharedMarket(streams, restored, market, "example.com"), held);
    const view = buildScreen({ ...sceneSnapshot("live"), liveDemoTrades: "configured", now: 1600, streams: shared }, initialUi({ detail: { kind: "market", id: "rehearsal", mode: "buy" } }));
    expect(view).toMatchObject({ detail: { rehearsal: { label: "Rehearsal market" }, stream: null, position: { claim: "Claim" } } });
  });

  it("joins the coin's synthetic entry when that is still listed", () => {
    const catalog = withRestored([synthetic([entry("newer", "9")])], [restored]);
    expect(catalog).toHaveLength(1);
    expect(catalog[0].markets?.map(m => m.id)).toEqual(["9", "1"]);
  });

  it("takes the coin from the market, or from the id when the market does not say", () => {
    const mintOf = (market: BroadcastMarket) => withRestored([], [{ ...restored, markets: [market] }])[0].mint;
    expect(mintOf({ ...entry("rehearsal", "1"), mint: "from-market" })).toBe("from-market");
    expect(mintOf({ ...entry("rehearsal", "1"), mint: undefined })).toBe(mint);
  });

  it("ignores an answer that is not synthetic", () => {
    const real = { id: "real", platform: "twitch", platformUrl: "https://twitch.tv/real", streamer: "wallet", markets: [entry("rehearsal", "1")] };
    expect(withRestored([], [real])).toEqual([]);
  });
});
