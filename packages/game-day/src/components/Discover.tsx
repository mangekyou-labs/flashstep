import type { Action, DiscoverView } from "~/screen-model";
import { Badge, card, fieldClass, ghostButton, hair, selectedFill } from "./kit";

type Dispatch = (a: Action) => void;

/** League row and Team search: the Follow controls. Shown on the Games tab, and on the first screen. */
export function FollowControls({ v, dispatch }: { v: DiscoverView; dispatch: Dispatch }) {
  return (
    <section aria-label="Follow Teams and leagues" className={`${card} space-y-2 p-3`}>
      <h2 className="text-xs font-semibold uppercase tracking-wide">Follow</h2>
      <div className="flex gap-1 overflow-x-auto" role="group" aria-label="Leagues">
        {v.leagues.map(l => (
          <button
            key={l.name}
            type="button"
            aria-pressed={l.followed}
            onClick={() => dispatch({ type: "toggle-follow", name: l.name })}
            className={`gl-press min-h-11 shrink-0 rounded-full border px-4 text-sm ${hair} ${l.followed ? selectedFill : ""}`}
          >
            {l.followed ? `Following ${l.name}` : l.name}
          </button>
        ))}
      </div>
      <label className="block text-sm">
        <span className="sr-only">Search Teams</span>
        <input
          type="search"
          value={v.query}
          onChange={e => dispatch({ type: "team-query", text: e.target.value })}
          placeholder="Search Teams"
          autoComplete="off"
          className={fieldClass}
        />
      </label>
      {v.query && v.search.length === 0 && <p className="text-sm">No Team by that name. Streamers and coins can&apos;t be Followed.</p>}
      {v.search.length > 0 && (
        <ul className={`divide-y ${hair}`}>
          {v.search.map(t => (
            <li key={t.key} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 truncate text-sm">
                {t.name} <span className="text-xs">{t.leagues} competition{t.leagues === 1 ? "" : "s"}</span>
              </span>
              <button type="button" aria-pressed={t.followed} onClick={() => dispatch({ type: "toggle-follow", name: t.key })} className={`${ghostButton} !min-h-10`}>
                {t.followed ? "Following" : "Follow"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A new Trader's first screen: the top Games (live first), the Follow controls, then every live Stream. */
export function FirstScreen({ v, dispatch }: { v: DiscoverView; dispatch: Dispatch }) {
  return (
    <div className="space-y-3">
      {v.topGames.length > 0 && (
        <section aria-label="Top Games">
          <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide">Top Games today</h2>
          <ul className={`${card} divide-y px-3 ${hair}`}>
            {v.topGames.map(g => (
              <li key={g.id}>
                <button type="button" onClick={() => dispatch({ type: "open-game", id: g.id })} className="flex min-h-12 w-full items-center justify-between gap-3 py-1 text-left">
                  <span className="min-w-0 truncate text-sm font-medium">{g.line}</span>
                  <span className="shrink-0 text-xs">{g.league}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <FollowControls v={v} dispatch={dispatch} />
      {v.liveStreams.length > 0 && (
        <section aria-label="Live Streams">
          <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide">Live Streams</h2>
          <ul className={`${card} divide-y px-3 ${hair}`}>
            {v.liveStreams.map(s => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: "stream", id: s.id });
                    dispatch({ type: "tab", tab: "streams" });
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-3 py-1 text-left"
                >
                  <span className="min-w-0 truncate text-sm font-medium">
                    {s.coin} <span className="font-normal">{s.streamer} · {s.platform}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs">
                    {s.viewers} <Badge tone="demo">Demo</Badge>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
