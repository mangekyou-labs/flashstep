import type { Action, DiscoverView, GameCardView, GamesView } from "~/screen-model";
import { FollowControls } from "./Discover";
import { Badge, ChipBadge, card, hair, inkButton, num, selectedFill } from "./kit";

type Dispatch = (a: Action) => void;

/** A followed Game that isn't held: one line, tap to expand into the full tile. */
function GameRow({ c, dispatch }: { c: GameCardView; dispatch: Dispatch }) {
  return (
    <button
      type="button"
      aria-expanded={false}
      onClick={() => dispatch({ type: "toggle-row", id: c.id })}
      className={`${card} flex min-h-12 w-full items-center justify-between gap-2 px-3 text-left`}
    >
      <span className="min-w-0 truncate text-sm">{c.line}</span>
      <span className="shrink-0 text-xs">{c.league}</span>
    </button>
  );
}

function GameCard({ c, dispatch }: { c: GameCardView; dispatch: Dispatch }) {
  if (c.display === "row" && !c.expanded) return <GameRow c={c} dispatch={dispatch} />;
  return (
    <article className={`${card} p-3`}>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>{c.league}</span>
        <span className="flex items-center gap-1.5">
          {c.held && <Badge>Held</Badge>}
          <ChipBadge chip={c.chip} />
        </span>
      </div>
      <button type="button" onClick={() => dispatch({ type: "open-game", id: c.id })} className="my-2 flex min-h-12 w-full items-center justify-between gap-2 text-left">
        <span className="text-base font-semibold">{c.home}</span>
        <span className={`${num} text-xl font-semibold`}>{c.mid}</span>
        <span className="text-right text-base font-semibold">{c.away}</span>
      </button>
      {c.scoreNote && <p className="mb-2 text-center text-xs">{c.scoreNote}</p>}
      {c.priceNote && <p className="mb-1 text-center text-xs">{c.priceNote}</p>}
      {c.prices && (
        <div className={`grid grid-cols-3 gap-2 ${c.dimmed ? "opacity-50" : ""}`}>
          {c.prices.map(t => (
            <button
              key={t.result}
              type="button"
              onClick={() => dispatch({ type: "open-game", id: c.id, result: t.result })}
              className={`gl-press min-h-12 rounded-[6px] border text-sm ${hair} ${t.won ? "ring-2 ring-[#2ecc71]" : ""}`}
            >
              {t.label}
              <span className={`${num} block text-base font-semibold`}>{t.price}</span>
            </button>
          ))}
        </div>
      )}
      {c.claim && (
        <button type="button" onClick={() => dispatch({ type: "claim-game", gameId: c.id })} className={`${inkButton} mt-2 w-full`}>
          {c.claim}
        </button>
      )}
      <div className="mt-2 flex justify-end gap-3">
        {c.display === "row" && (
          <button type="button" onClick={() => dispatch({ type: "toggle-row", id: c.id })} className="min-h-10 text-sm underline underline-offset-2">
            Collapse
          </button>
        )}
        <button type="button" aria-pressed={c.followed} onClick={() => dispatch({ type: "toggle-follow", name: c.followKey })} className="min-h-10 text-sm underline underline-offset-2">
          {c.followLabel}
        </button>
      </div>
    </article>
  );
}

export function GamesTab({ v, discover, dispatch }: { v: GamesView; discover: DiscoverView; dispatch: Dispatch }) {
  return (
    <div className="mx-auto w-full max-w-xl space-y-3 p-3 pb-24">
      <FollowControls v={discover} dispatch={dispatch} />
      <div className="flex gap-1 overflow-x-auto" role="group" aria-label="League">
        {v.leagues.map(l => (
          <button
            key={l.label}
            type="button"
            aria-pressed={l.selected}
            onClick={() => dispatch({ type: "league", league: l.label })}
            className={`gl-press min-h-11 shrink-0 rounded-full border px-4 text-sm ${hair} ${l.selected ? selectedFill : ""}`}
          >
            {l.label}
          </button>
        ))}
      </div>
      {v.sections.map(s => {
        const cards = s.cards.map(c => <GameCard key={c.id} c={c} dispatch={dispatch} />);
        return s.collapsed ? (
          <details key={s.heading} className="space-y-3">
            <summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold uppercase tracking-wide">
              {s.heading} ({s.cards.length})
            </summary>
            <div className="space-y-3">{cards}</div>
          </details>
        ) : (
          <section key={s.heading} className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide">{s.heading}</h2>
            {cards}
          </section>
        );
      })}
      <p className="text-sm">{v.footnote}</p>
    </div>
  );
}
