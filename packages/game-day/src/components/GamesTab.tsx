import type { Action, GameCardView, GamesView } from "~/screen-model";
import { Badge, ChipBadge, card, hair, inkButton, num, selectedFill } from "./kit";

type Dispatch = (a: Action) => void;

function GameCard({ c, dispatch }: { c: GameCardView; dispatch: Dispatch }) {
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
      <div className="mt-2 flex justify-end">
        <button type="button" aria-pressed={c.followed} onClick={() => dispatch({ type: "toggle-follow", name: c.home })} className="min-h-10 text-sm underline underline-offset-2">
          {c.followLabel}
        </button>
      </div>
    </article>
  );
}

export function GamesTab({ v, dispatch }: { v: GamesView; dispatch: Dispatch }) {
  return (
    <div className="mx-auto w-full max-w-xl space-y-3 p-3 pb-24">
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
      {v.sections.map(s => (
        <section key={s.heading} className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide">{s.heading}</h2>
          {s.cards.map(c => (
            <GameCard key={c.id} c={c} dispatch={dispatch} />
          ))}
        </section>
      ))}
      <p className="text-sm">{v.footnote}</p>
    </div>
  );
}
