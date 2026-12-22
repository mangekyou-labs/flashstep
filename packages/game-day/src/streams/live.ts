import { getAddressDecoder } from "@solana/kit";
import {
  decodeMarket, isMarketAccount, isRehearsalName, LOOKBACK_SECS, marketChance, PREDICT_PROGRAM, withoutRehearsalMarker,
} from "@flashstep/predict-client";
import type { ReadingProgress, ReportSource, StreamMarketSource, StreamSource } from "~/screen-model";
import type { ChainUpdate } from "~/slate/client";
import type { BroadcastMarket, BroadcastState, BroadcastStream } from "./broadcast";
import type { ConsoleStream } from "./console-client";
import { playerFor } from "./player";

const READING = [211, 174, 42, 75, 49, 201, 134, 113];
const EMPTY_ADDRESS = "11111111111111111111111111111111";
const addressDecoder = getAddressDecoder();
const keyAt = (bytes: Uint8Array, offset: number) => addressDecoder.decode(bytes.subarray(offset, offset + 32));

function decode(update: ChainUpdate, discriminator: number[], minimumLength: number) {
  try {
    const bytes = Uint8Array.from(atob(update.data), char => char.charCodeAt(0));
    if (bytes.length >= minimumLength && discriminator.every((byte, i) => bytes[i] === byte)) return bytes;
  } catch {
    // Discard invalid accounts.
  }
  return undefined;
}

export function readingData(update: ChainUpdate) {
  const bytes = decode(update, READING, 126);
  if (!bytes) return undefined;
  const view = new DataView(bytes.buffer);
  return {
    market: keyAt(bytes, 8),
    mint: keyAt(bytes, 40),
    address: update.pubkey,
    pinnedAt: Number(view.getBigInt64(72, true)),
    finalized: bytes[112] === 1,
    sampleCount: view.getUint16(114, true),
    emptySlices: bytes[116],
    thin: bytes[117] === 1,
    medianPrice: view.getBigUint64(118, true),
  };
}

/** The fork's market accounts are longer than Predict's. */
const isForkMarket = (bytes: Uint8Array) => bytes.length >= 600;

/** A Predict market the keeper named as a rehearsal. The chain says so itself, seeded or not and whatever the catalog says. */
function namedRehearsal(update: ChainUpdate): boolean {
  const bytes = decode(update, [], 379);
  return !!bytes && isMarketAccount(bytes) && !isForkMarket(bytes) && isRehearsalName(decodeMarket(bytes).name);
}

export function decodeStreamMarket(update: ChainUpdate, now: number) {
  const bytes = decode(update, [], 379);
  if (!bytes || !isMarketAccount(bytes)) return undefined;
  const market = decodeMarket(bytes);
  if (market.lZero <= 0n && !market.resolved) return undefined;
  const fork = isForkMarket(bytes);
  const view = new DataView(bytes.buffer);
  const opensAt = fork ? Number(view.getBigInt64(397, true)) : market.startTs;
  const startPinnedAt = fork ? Number(view.getBigInt64(448, true)) : market.startTs;
  const endPinnedAt = fork ? Number(view.getBigInt64(456, true)) : market.endTs + LOOKBACK_SECS;
  const chance = marketChance(bytes, market, Math.max(now, opensAt)) ?? 50;
  const source: StreamMarketSource = {
    id: update.pubkey,
    title: fork ? market.name : withoutRehearsalMarker(market.name),
    template: (fork ? bytes[407] === 1 : / above /i.test(market.name)) ? "mcap" : "updown",
    windowMin: (fork ? endPinnedAt - startPinnedAt > 600 : /\b15\b/.test(market.name)) ? 15 : 5,
    opensAt,
    closesAt: market.endTs,
    lookbackSecs: endPinnedAt - market.endTs,
    chance,
    history: [chance],
    feeBps: fork ? view.getUint16(405, true) : undefined,
    resolver: market.authority,
    outcomeMints: fork ? undefined : { YES: market.yesMint, NO: market.noMint },
    outcome: market.resolved ? (["", "yes", "no", "split"] as const)[market.winningSide] || undefined : undefined,
  };
  return {
    fork, market, source, startPinnedAt, endPinnedAt,
    readingMarket: fork ? keyAt(bytes, 416) : update.pubkey,
    streamer: fork ? keyAt(bytes, 536) : EMPTY_ADDRESS,
  };
}

function phaseOneListing(entry: BroadcastMarket, source: StreamMarketSource): StreamMarketSource {
  const readingPins = entry.mint && entry.readingMarket && entry.endPinnedAt
    ? { mint: entry.mint, market: entry.readingMarket, start: entry.opensAt, end: entry.endPinnedAt,
        thresholdLamports: entry.thresholdLamports, marketId: entry.id }
    : undefined;
  return {
    ...source,
    opensAt: entry.opensAt,
    closesAt: entry.closesAt,
    windowMin: entry.windowMin ?? source.windowMin,
    outcome: entry.split && source.outcome === "no" ? "split" : source.outcome,
    readingPins,
  };
}

export function reportTopUp(top: BroadcastMarket["topUp"]): ReportSource["topUp"] {
  if (!top) return undefined;
  return { slot: top.slot, holders: top.holders.map(h => ({ ...h, shares: BigInt(h.shares), paid: BigInt(h.paid) })) };
}

export function projectLiveStreams(
  catalog: ConsoleStream[],
  marketAccounts: Record<string, ChainUpdate>,
  readingAccounts: Record<string, ChainUpdate>,
  now: number,
  parentHost: string,
  syntheticMarkets: string[] = [],
): { streams: StreamSource[]; readings: Record<string, ReadingProgress> } {
  const registrations = catalog.filter(stream => !stream.synthetic).filter(stream => stream.verified);
  // Markets no verified Stream may show: those the service names, and those that say so on chain.
  const syntheticAccounts = new Set([
    ...syntheticMarkets, ...Object.values(marketAccounts).filter(namedRehearsal).map(update => update.pubkey),
  ]);
  const synthetics = catalog.filter(stream => stream.synthetic);
  const byMarketAndPin = new Map<string, NonNullable<ReturnType<typeof readingData>>>();
  const streams = new Map<string, StreamSource>();
  const readings: Record<string, ReadingProgress> = {};
  for (const update of Object.values(readingAccounts)) {
    const reading = readingData(update);
    if (reading) byMarketAndPin.set(`${reading.market}:${reading.pinnedAt}`, reading);
  }
  for (const record of registrations) {
    const player = playerFor(record.platformUrl, { parentHost });
    if (!player) continue;
    streams.set(record.id, {
      id: record.id,
      coin: record.coin ?? record.mint,
      streamer: record.streamer,
      platform: player.platform,
      viewers: 0,
      player,
      markets: [],
    });
  }
  for (const { id, coin, mint } of synthetics) streams.set(id, { id, synthetic: true, coin: coin ?? mint, markets: [] });
  // A synthetic entry holds only the Predict markets it lists, and never takes one a verified Stream lists.
  const listings = new Map([...synthetics, ...registrations].flatMap(record => (record.markets ?? [])
    .filter(entry => record.synthetic ? entry.program === PREDICT_PROGRAM : !syntheticAccounts.has(entry.account))
    .map(entry => [entry.account, { record, entry }] as const)));
  const shown = new Set<string>();
  for (const update of Object.values(marketAccounts)) {
    const decoded = decodeStreamMarket(update, now);
    if (!decoded) continue;
    const { fork, market, streamer } = decoded;
    const listing = listings.get(update.pubkey);
    if (listing && (listing.entry.id !== String(market.marketId) || listing.entry.closesAt !== market.endTs)) continue;
    if (!listing && syntheticAccounts.has(update.pubkey)) continue;
    if (listing?.record.synthetic && fork) {
      shown.add(update.pubkey);
      continue;
    }
    const source = !fork && listing ? phaseOneListing(listing.entry, decoded.source) : decoded.source;
    const readingMarket = source.readingPins?.market ?? decoded.readingMarket;
    const start = byMarketAndPin.get(`${readingMarket}:${source.readingPins?.start ?? decoded.startPinnedAt}`);
    const end = byMarketAndPin.get(`${readingMarket}:${source.readingPins?.end ?? decoded.endPinnedAt}`);
    const mint = (start ?? end)?.mint;
    const matches = listing ? [listing.record] : registrations.filter(record =>
      (mint ? record.mint === mint : !fork && !!record.coin && market.name.startsWith(`${record.coin} `))
      && (streamer === EMPTY_ADDRESS || streamer === record.streamer),
    );
    if (matches.length !== 1) continue;
    const stream = streams.get(matches[0].id);
    if (!stream) continue;

    if (!fork && listing && !source.outcome) {
      source.waitingForOpen = !start?.finalized || start.thin || start.mint !== listing.record.mint;
    }
    const report: ReportSource["readings"] = [];
    if (start?.finalized && start.mint === matches[0].mint) report.push({ ...start, label: "Start Reading" });
    if (end?.finalized && end.mint === matches[0].mint) report.push({ ...end, label: "End Reading" });
    if (report.length === 2) {
      source.report = { readings: report, topUp: reportTopUp(listing?.entry.topUp) };
      if (source.outcome === "split") source.splitWhy = report.some(reading => reading.thin) ? "thin" : "tie";
    }
    stream.markets.push(source);
    shown.add(source.id);
    if (end?.finalized) readings[source.id] = { samples: end.sampleCount, needed: 20, slices: { filled: Math.max(0, 6 - end.emptySlices), total: 6 } };
  }
  for (const { record, entry } of listings.values()) {
    if (entry.program !== PREDICT_PROGRAM || shown.has(entry.account) || now >= entry.closesAt) continue;
    const stream = streams.get(record.id);
    stream?.markets.push(phaseOneListing(entry, {
      id: entry.account, title: entry.windowMin ? `Will ${entry.coin} be up in ${entry.windowMin} min?` : "Above a market cap",
      template: entry.windowMin ? "updown" : "mcap", windowMin: entry.windowMin ?? 5, opensAt: entry.opensAt,
      closesAt: entry.closesAt, lookbackSecs: LOOKBACK_SECS, chance: 50, history: [], waitingForOpen: true,
    }));
  }
  return { streams: [...streams.values()], readings };
}

/** Shared markets remain addressable after they leave the Slate's live account feed. */
export function attachSharedMarket(
  streams: StreamSource[],
  broadcast: BroadcastStream,
  market: BroadcastState,
  parentHost: string,
): StreamSource[] {
  if (broadcast.synthetic && market.program !== PREDICT_PROGRAM) return streams;
  const holder = streams.find(stream => stream.markets.some(item => item.id === market.account));
  const feedStream = (broadcast.synthetic ? undefined : holder) ?? streams.find(stream => stream.id === broadcast.id);
  const feedMarket = (holder ?? feedStream)?.markets.find(item => item.id === market.account);
  const chance = market.yes ?? feedMarket?.chance ?? 50;
  const state: StreamMarketSource = {
    ...feedMarket,
    id: market.account,
    title: market.title,
    template: market.windowMin ? "updown" : "mcap",
    windowMin: market.windowMin ?? feedMarket?.windowMin ?? 5,
    opensAt: feedMarket?.opensAt ?? market.opensAt,
    closesAt: market.closesAt,
    lookbackSecs: feedMarket?.lookbackSecs ?? LOOKBACK_SECS,
    chance,
    history: feedMarket?.history ?? [chance],
    outcome: market.outcome,
    resolver: market.resolver,
    waitingForOpen: feedMarket?.waitingForOpen,
    outcomeMints: market.outcomeMints ?? feedMarket?.outcomeMints,
  };
  const source = market.program === PREDICT_PROGRAM ? phaseOneListing(market, state) : state;
  if (source.report && market.topUp) source.report = { ...source.report, topUp: reportTopUp(market.topUp) };
  // Once the catalog drops a synthetic entry, a verified Stream on the same coin may have matched its market.
  const rest = holder === feedStream ? streams : streams.map(stream => stream === holder
    ? { ...stream, markets: stream.markets.filter(item => item !== feedMarket) }
    : stream);
  if (feedStream) {
    return rest.map(stream => stream === feedStream
      ? { ...stream, markets: [...stream.markets.filter(item => item !== feedMarket), source] }
      : stream);
  }
  if (broadcast.synthetic) return [...rest, { id: broadcast.id, synthetic: true, coin: market.coin, markets: [source] }];
  const player = playerFor(broadcast.platformUrl, { parentHost });
  if (!player) return streams;
  return [...streams, {
    id: broadcast.id, coin: market.coin, platform: player.platform, streamer: broadcast.streamer,
    viewers: 0, player, markets: [source],
  }];
}
