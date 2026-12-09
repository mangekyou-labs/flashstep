import { decodeMarket, FORK_PROGRAM, phi } from "@flashstep/predict-client";

export type BroadcastMarket = {
  id: string;
  account: string;
  program: string;
  coin: string;
  windowMin?: 5 | 15;
  opensAt: number;
  closesAt: number;
  split?: true;
};
export type BroadcastStream = {
  id: string;
  streamer: string;
  platform: string;
  platformUrl: string;
  markets: BroadcastMarket[];
};
export type BroadcastState = BroadcastMarket & {
  title: string;
  resolver: string;
  yes: number | null;
  outcome?: "yes" | "no" | "split";
};
export type MarketUpdate = { owner: string; data: Uint8Array; slot: bigint };
export type SubscribeMarket = (account: string, onUpdate: (update: MarketUpdate) => void) => () => void;

const marketDiscriminator = [219, 190, 213, 55, 0, 227, 198, 154];

export function watchBroadcastMarket({
  market,
  now,
  subscribe,
  onMarket,
}: {
  market: BroadcastMarket;
  now: () => number;
  subscribe: SubscribeMarket;
  onMarket: (state: BroadcastState) => void;
}) {
  let lastSlot = -1n;
  return subscribe(market.account, ({ owner, data, slot }) => {
    if (slot < lastSlot || owner !== market.program || data.length < 379 ||
      !marketDiscriminator.every((byte, offset) => data[offset] === byte)) return;
    const account = decodeMarket(data);
    if (account.marketId.toString() !== market.id || account.lZero === 0n && !account.resolved) return;
    const outcome = account.resolved
      ? account.winningSide === 1 ? "yes"
        : account.winningSide === 3 && owner === FORK_PROGRAM || account.winningSide === 2 && market.split ? "split"
        : account.winningSide === 2 ? "no" : undefined
      : undefined;
    if (account.resolved && !outcome) return;
    const raw = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const reserve = (offset: number) => raw.getBigUint64(offset, true) | (raw.getBigUint64(offset + 8, true) << 64n);
    const remaining = account.endTs - now();
    // Marginal pm-AMM price from the pool reserves and time-adjusted liquidity.
    const yes = !outcome && remaining > 0
      ? Math.round(100 * phi(Number(reserve(224) - reserve(208)) / (Number(account.lZero) * Math.sqrt(remaining))))
      : null;
    const title = market.windowMin ? `Will ${market.coin} be up in ${market.windowMin} min?` : account.name;
    lastSlot = slot;
    onMarket({ ...market, title, resolver: account.authority, yes, outcome });
  });
}

export const isShortMarketId = (id: string) => /^(0|[1-9]\d{0,19})$/.test(id);

export const broadcastUrl = (origin: string, streamId: string) => `${origin}/overlay/${encodeURIComponent(streamId)}`;
export const shortMarketUrl = (origin: string, marketId: string) => `${origin}/s/${marketId}`;

export function marketChatLine(market: BroadcastState, origin: string): string {
  const question = market.title.replace(/\s+/g, " ").trim();
  const display = market.outcome ? resultText[market.outcome] : market.yes === null ? "Awaiting result" : `${market.yes}¢`;
  return `${question} ${display} → ${shortMarketUrl(origin, market.id)}`;
}

export const resultText = { yes: "YES", no: "NO", split: "Split" } as const;
