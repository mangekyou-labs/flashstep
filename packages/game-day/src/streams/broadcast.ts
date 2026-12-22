import { decodeMarket, FORK_PROGRAM, isMarketAccount, marketChance, PREDICT_PROGRAM } from "@flashstep/predict-client";

export type BroadcastMarket = {
  id: string;
  account: string;
  program: string;
  coin: string;
  windowMin?: 5 | 15;
  opensAt: number;
  closesAt: number;
  split?: true;
  mint?: string;
  readingMarket?: string;
  endPinnedAt?: number;
  thresholdLamports?: string;
  topUp?: { slot: number; holders: { owner: string; shares: string; paid: string; done: boolean }[] };
};
export type BroadcastStream = { id: string; markets: BroadcastMarket[] } & (
  | { synthetic?: undefined; streamer: string; platform: string; platformUrl: string }
  | { synthetic: true }
);
/** The markets a page may show: a synthetic Streamer has Predict markets only. */
export const shownMarkets = (stream: BroadcastStream): BroadcastMarket[] =>
  stream.synthetic ? stream.markets.filter(market => market.program === PREDICT_PROGRAM) : stream.markets;
export type BroadcastState = BroadcastMarket & {
  title: string;
  resolver: string;
  outcomeMints?: { YES: string; NO: string };
  yes: number | null;
  outcome?: "yes" | "no" | "split";
};
export type MarketUpdate = { owner: string; data: Uint8Array; slot: bigint };
export type SubscribeMarket = (account: string, onUpdate: (update: MarketUpdate) => void) => () => void;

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
    if (slot < lastSlot || owner !== market.program || !isMarketAccount(data)) return;
    const account = decodeMarket(data);
    if (account.marketId.toString() !== market.id || account.lZero === 0n && !account.resolved) return;
    const outcome = account.resolved
      ? account.winningSide === 1 ? "yes"
        : account.winningSide === 3 && owner === FORK_PROGRAM || account.winningSide === 2 && market.split ? "split"
        : account.winningSide === 2 ? "no" : undefined
      : undefined;
    if (account.resolved && !outcome) return;
    const yes = marketChance(data, account, now());
    const title = market.windowMin ? `Will ${market.coin} be up in ${market.windowMin} min?` : account.name;
    lastSlot = slot;
    onMarket({ ...market, title, resolver: account.authority, yes, outcome, outcomeMints: { YES: account.yesMint, NO: account.noMint } });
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
