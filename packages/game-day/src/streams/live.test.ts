import { address, getAddressEncoder } from "@solana/kit";
import { expect, it } from "vitest";
import type { ChainUpdate } from "~/slate/client";
import { projectLiveStreams } from "./live";

const mint = address("So11111111111111111111111111111111111111112");
const key = getAddressEncoder();
const bytes = (kind: ChainUpdate["kind"], pubkey: string, bytes: Uint8Array): ChainUpdate =>
  ({ kind, pubkey, slot: 10, data: btoa(String.fromCharCode(...bytes)) });

it("uses the Reading mint to match a Stream's live market and prices reserve changes at the current slot", () => {
  const market = new Uint8Array(600);
  const m = new DataView(market.buffer);
  market.set([219, 190, 213, 55, 0, 227, 198, 154]);
  market.set(new TextEncoder().encode("COIN higher in 5 minutes?"), 315);
  m.setBigInt64(184, 1500n, true);
  m.setBigUint64(192, 10n, true);
  m.setBigUint64(208, 100n, true);
  m.setBigUint64(224, 200n, true);
  m.setBigInt64(397, 1200n, true);
  m.setBigInt64(448, 1200n, true);
  m.setBigInt64(456, 1530n, true);

  const reading = new Uint8Array(170);
  const r = new DataView(reading.buffer);
  reading.set([211, 174, 42, 75, 49, 201, 134, 113]);
  reading.set(key.encode(mint), 40);
  r.setBigInt64(72, 1530n, true);
  reading[112] = 1;
  r.setUint16(114, 22, true);
  reading[116] = 1;

  const catalog = [
    { id: "other", platform: "twitch", platformUrl: "https://twitch.tv/other", coin: "COIN", streamer: "another", mint: "different", ended: false, verified: true },
    { id: "stream", platform: "twitch", platformUrl: "https://twitch.tv/streamer", coin: "COIN", streamer: "streamer", mint, ended: false, verified: true },
  ];
  const project = () => projectLiveStreams(catalog, { market: bytes("market", "market", market) }, { end: bytes("reading", "end", reading) }, 1400, "example.com");
  const initial = project();
  expect(initial.streams.find(s => s.id === "other")?.markets).toEqual([]);
  expect(initial.streams.find(s => s.id === "stream")?.markets[0]).toMatchObject({ id: "market", chance: 84, windowMin: 5, lookbackSecs: 30 });
  expect(initial.readings.market).toEqual({ samples: 22, needed: 20, slices: { filled: 5, total: 6 } });
  m.setBigUint64(224, 100n, true);
  expect(project().streams.find(s => s.id === "stream")?.markets[0].chance).toBe(50);
});
