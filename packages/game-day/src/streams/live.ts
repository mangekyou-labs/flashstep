import { getAddressDecoder } from "@solana/kit";
import { decodeMarket, LOOKBACK_SECS, phi } from "@flashstep/predict-client";
import type { ReadingProgress, ReportSource, StreamMarketSource, StreamSource } from "~/screen-model";
import type { ChainUpdate } from "~/slate/client";
import type { BroadcastState, BroadcastStream } from "./broadcast";
import type { ConsoleStream } from "./console-client";
import { playerFor } from "./player";

const MARKET = [219, 190, 213, 55, 0, 227, 198, 154];
const READING = [211, 174, 42, 75, 49, 201, 134, 113];
const EMPTY_ADDRESS = "11111111111111111111111111111111";
const addressDecoder = getAddressDecoder();
const keyAt = (bytes: Uint8Array, offset: number) => addressDecoder.decode(bytes.subarray(offset, offset + 32));
const u128 = (view: DataView, offset: number) => view.getBigUint64(offset, true) | (view.getBigUint64(offset + 8, true) << 64n);

function decode(update: ChainUpdate, discriminator: number[], minimumLength: number) {
  try {
    const bytes = Uint8Array.from(atob(update.data), char => char.charCodeAt(0));
    if (bytes.length >= minimumLength && discriminator.every((byte, i) => bytes[i] === byte)) return bytes;
  } catch {
    // Discard invalid accounts.
  }
  return undefined;
}

function readingData(update: ChainUpdate) {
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

export function decodeStreamMarket(update: ChainUpdate, now: number) {
  const bytes = decode(update, MARKET, 379);
  if (!bytes) return undefined;
  const market = decodeMarket(bytes);
  if (market.lZero <= 0n) return undefined;
  const fork = bytes.length >= 600;
  const view = new DataView(bytes.buffer);
  const opensAt = fork ? Number(view.getBigInt64(397, true)) : market.startTs;
  const startPinnedAt = fork ? Number(view.getBigInt64(448, true)) : market.startTs;
  const endPinnedAt = fork ? Number(view.getBigInt64(456, true)) : market.endTs + LOOKBACK_SECS;
  const remaining = Math.max(1, market.endTs - Math.max(now, opensAt));
  const z = Number(u128(view, 224) - u128(view, 208)) / (Number(market.lZero) * Math.sqrt(remaining));
  const chance = Math.round(100 * phi(z));
  const source: StreamMarketSource = {
    id: update.pubkey,
    title: market.name,
    template: (fork ? bytes[407] === 1 : / above /i.test(market.name)) ? "mcap" : "updown",
    windowMin: (fork ? endPinnedAt - startPinnedAt > 600 : /\b15\b/.test(market.name)) ? 15 : 5,
    opensAt,
    closesAt: market.endTs,
    lookbackSecs: endPinnedAt - market.endTs,
    chance,
    history: [chance],
    feeBps: fork ? view.getUint16(405, true) : undefined,
    resolver: market.authority,
    outcome: market.resolved ? (["", "yes", "no", "split"] as const)[market.winningSide] || undefined : undefined,
  };
  return {
    fork, market, source, startPinnedAt, endPinnedAt,
    readingMarket: fork ? keyAt(bytes, 416) : update.pubkey,
    streamer: fork ? keyAt(bytes, 536) : EMPTY_ADDRESS,
  };
}

export function projectLiveStreams(
  catalog: ConsoleStream[],
  marketAccounts: Record<string, ChainUpdate>,
  readingAccounts: Record<string, ChainUpdate>,
  now: number,
  parentHost: string,
): { streams: StreamSource[]; readings: Record<string, ReadingProgress> } {
  const registrations = catalog.filter(stream => stream.verified);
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
  for (const update of Object.values(marketAccounts)) {
    const decoded = decodeStreamMarket(update, now);
    if (!decoded) continue;
    const { fork, market, source, startPinnedAt, endPinnedAt, readingMarket, streamer } = decoded;
    const start = byMarketAndPin.get(`${readingMarket}:${startPinnedAt}`);
    const end = byMarketAndPin.get(`${readingMarket}:${endPinnedAt}`);
    const mint = (start ?? end)?.mint;
    const matches = registrations.filter(record =>
      (mint ? record.mint === mint : !fork && !!record.coin && market.name.startsWith(`${record.coin} `))
      && (streamer === EMPTY_ADDRESS || streamer === record.streamer),
    );
    if (matches.length !== 1) continue;
    const stream = streams.get(matches[0].id);
    if (!stream) continue;

    const report: ReportSource["readings"] = [];
    if (start?.finalized) report.push({ ...start, label: "Start Reading" });
    if (end?.finalized) report.push({ ...end, label: "End Reading" });
    if (report.length === 2) {
      source.report = { readings: report };
      if (source.outcome === "split") source.splitWhy = report.some(reading => reading.thin) ? "thin" : "tie";
    }
    stream.markets.push(source);
    if (end?.finalized) readings[source.id] = { samples: end.sampleCount, needed: 20, slices: { filled: Math.max(0, 6 - end.emptySlices), total: 6 } };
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
  const feedStream = streams.find(stream => stream.markets.some(item => item.id === market.account))
    ?? streams.find(stream => stream.id === broadcast.id);
  const feedMarket = feedStream?.markets.find(item => item.id === market.account);
  const chance = market.yes ?? feedMarket?.chance ?? 50;
  const source: StreamMarketSource = {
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
  };
  if (feedStream) {
    return streams.map(stream => stream === feedStream
      ? { ...stream, markets: [...stream.markets.filter(item => item !== feedMarket), source] }
      : stream);
  }
  const player = playerFor(broadcast.platformUrl, { parentHost });
  if (!player) return streams;
  return [...streams, {
    id: broadcast.id, coin: market.coin, platform: player.platform, streamer: broadcast.streamer,
    viewers: 0, player, markets: [source],
  }];
}
