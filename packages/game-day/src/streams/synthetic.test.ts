/** A synthetic Streamer: the operator's rehearsal markets, projected from `/streams` and `/market/:id` (ticket 29). */
import { address, getAddressEncoder } from "@solana/kit";
import { FORK_PROGRAM, PREDICT_PROGRAM } from "@flashstep/predict-client";
import { describe, expect, it } from "vitest";
import type { ChainUpdate } from "~/slate/client";
import { type BroadcastMarket, type BroadcastState, shownMarkets } from "./broadcast";
import type { ConsoleStream } from "./console-client";
import { attachSharedMarket, projectLiveStreams } from "./live";

const mint = address("So11111111111111111111111111111111111111112");
const key = getAddressEncoder();
const SYNTHETIC_ID = `synthetic-${mint}`;

function marketAccount(pubkey: string, id: bigint, size = 379): ChainUpdate {
  const data = new Uint8Array(size);
  const view = new DataView(data.buffer);
  data.set([219, 190, 213, 55, 0, 227, 198, 154]);
  data.set(new TextEncoder().encode("$COIN higher in 5 minutes?"), 315);
  view.setBigUint64(40, id, true);
  view.setBigInt64(184, 1500n, true);
  view.setBigUint64(192, 10n, true);
  view.setBigUint64(208, 100n, true);
  view.setBigUint64(224, 100n, true);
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
