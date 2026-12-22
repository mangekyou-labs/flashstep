import type { GameState } from "~/screen-model/derive";
import { sideCents } from "~/screen-model/derive";
import type { MarketOutcome, Result, Side, StreamMarketSource } from "~/screen-model/types";
import type { CardSpec, Outcome } from "./card";

export type ShareOption = { label: string; spec: CardSpec };

const price = (cents: number) => Math.min(100, Math.max(0, Math.round(cents)));
const entry = (cost: number, shares: number) => Math.max(1, price((cost / shares) * 100));

function positionOutcome(outcome: MarketOutcome | undefined, side: Side): Outcome | undefined {
  if (!outcome || outcome === "split" || outcome === "refund") return outcome;
  return outcome.toUpperCase() === side ? "won" : "lost";
}

export function gameShareOptions(game: GameState, result: Result): ShareOption[] {
  const { home, away, prices, result: settled } = game.src;
  const base = { kind: "game", home, away, prices: { home: price(prices.home), draw: price(prices.draw), away: price(prices.away) } } as const;
  const market: ShareOption = {
    label: "Market",
    spec: { ...base, result: settled ?? result, outcome: settled ? "won" : undefined },
  };
  const positions = game.held.filter(p => p.contracts > 0 && p.cost > 0).map((p): ShareOption => {
    const selection = p.result ?? result;
    const label = p.kind === "other" ? p.label : { home, draw: "Draw", away }[selection];
    const yes = p.kind === "other" ? p.otherPrice : prices[selection];
    return {
      label: `Position · ${p.side} · ${label}`,
      spec: {
        ...base,
        result: selection,
        side: p.side,
        subject: p.kind === "other" ? label : undefined,
        entry: entry(p.cost, p.contracts),
        now: yes === undefined ? undefined : price(sideCents(yes, p.side)),
        outcome: positionOutcome(game.outcomeOf(p), p.side),
        usdIn: Math.round(p.cost * 100) / 100,
      },
    };
  });
  return [market, ...positions];
}

export function streamShareOptions(title: string, market: StreamMarketSource, rehearsal = false): ShareOption[] {
  const base = { kind: "market", title: title.replace(/^\$/, ""), now: price(market.chance), ...(rehearsal ? { rehearsal: true as const } : {}) } as const;
  const options: ShareOption[] = [{ label: "Market", spec: { ...base, outcome: positionOutcome(market.outcome, "YES") } }];
  const pos = market.position;
  if (pos && pos.shares > 0 && pos.cost !== null && pos.cost > 0) {
    options.push({
      label: `Position · ${pos.side}`,
      spec: {
        ...base,
        side: pos.side,
        entry: entry(pos.cost, pos.shares),
        now: price(sideCents(market.chance, pos.side)),
        outcome: positionOutcome(market.outcome, pos.side),
      },
    });
  }
  return options;
}
