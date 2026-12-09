import type { ReactNode } from "react";
import type { Action, DiscoverView, ExposureLineView, PositionRowView, PositionsView, Target } from "~/screen-model";
import { FirstScreen } from "./Discover";
import { Badge, card, ghostButton, hair, inkButton, moneyColor, num, selectedFill, sideColor } from "./kit";

type Dispatch = (a: Action) => void;

const DOT = { claim: "bg-[#2ecc71]", soon: "bg-[#e0a100]", idle: "bg-[#1c1c1a]/30 dark:bg-[#f3f4f2]/30" };

const open = (t: Target): Action => (t.kind === "game" ? { type: "open-game", id: t.id } : { type: "open-market", id: t.id });

function Row({ r, dispatch }: { r: PositionRowView; dispatch: Dispatch }) {
    return (
    <li className="flex items-center gap-2 border-b py-1 last:border-b-0" style={{ borderColor: "rgba(128,128,128,.25)" }}>
      <button type="button" onClick={() => dispatch(open(r.open))} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 text-left">
        <span className={`size-2.5 shrink-0 rounded-full ${DOT[r.dot]}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block text-sm font-semibold">
            {r.demo && <span className="mr-1 text-xs font-normal text-[#8a6508] dark:text-[#e6b84a]">Demo</span>}
            {r.title}
            {r.side && <span className="font-normal"> · {r.side}</span>}
          </span>
          <span className="block truncate text-xs">{r.sub}</span>
        </span>
        <span className={`${num} shrink-0 text-right text-sm`}>
          {r.value}
          <span className="block text-xs" style={{ color: moneyColor(r.pl) }}>
            {r.pl.text}
          </span>
        </span>
      </button>
      {r.action && (
        <button
          type="button"
          onClick={() => dispatch(r.action!.intent)}
          disabled={r.action.disabled}
          title={r.action.disabledReason}
          className={`${r.action.kind === "claim" ? inkButton : ghostButton} shrink-0 !min-h-10 !px-3 text-sm`}
        >
          {r.action.label}
        </button>
      )}
    </li>
  );
}

function Line({ l }: { l: ExposureLineView }) {
  return (
    <div className="min-w-0 flex-1 basis-40">
      <p className="mb-1 flex items-center gap-1.5 text-xs uppercase tracking-wide">
        {l.title}
        {l.demo && <Badge tone="demo">Demo</Badge>}
      </p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-sm">
        <dt>If sold now</dt>
        <dd className={`${num} text-right font-semibold`}>{l.ifSoldNow}</dd>
        <dt>Most you can win</dt>
        <dd className={`${num} text-right`} style={{ color: sideColor("YES") }}>{l.mostWin}</dd>
        <dt>Most you can lose</dt>
        <dd className={`${num} text-right`} style={{ color: sideColor("NO") }}>{l.mostLose}</dd>
      </dl>
    </div>
  );
}

const H2 = ({ children }: { children: string }) => (
  <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide">{children}</h2>
);

export function PositionsTab({ v, discover, dispatch, recap }: { v: PositionsView; discover: DiscoverView; dispatch: Dispatch; recap?: ReactNode }) {
  const link = (label: string, panel: "whatif" | "details" | "liquidity") => (
    <button type="button" aria-expanded={v.panel === panel} onClick={() => dispatch({ type: "panel", panel })} className="min-h-10 text-sm underline underline-offset-2">
      {label}
    </button>
  );
  return (
    <div className="mx-auto w-full max-w-xl space-y-5 p-3 pb-24">
      {v.claim.length > 0 && (
        <section aria-label="Ready to claim">
          <H2>Ready to claim</H2>
          <ul className={`${card} px-3`}>{v.claim.map(r => <Row key={r.key} r={r} dispatch={dispatch} />)}</ul>
          {v.claimNote && <p className="mt-1 px-1 text-xs opacity-70">{v.claimNote}</p>}
        </section>
      )}
      <section aria-label="Your positions">
        <H2>Your positions, next to settle first</H2>
        {v.next.length > 0 ? (
          <ul className={`${card} px-3`}>{v.next.map(r => <Row key={r.key} r={r} dispatch={dispatch} />)}</ul>
        ) : (
          <p className={`${card} p-4 text-sm`}>{v.emptyText}</p>
        )}
      </section>
      {recap}
      {discover.newTrader && <FirstScreen v={discover} dispatch={dispatch} />}
      <section aria-label="Find a market">
        <div className="mb-1 flex items-center justify-between">
          <H2>Find a market</H2>
          <span className="text-sm">
            <button type="button" className="underline" onClick={() => dispatch({ type: "tab", tab: "games" })}>All Games</button> ·{" "}
            <button type="button" className="underline" onClick={() => dispatch({ type: "tab", tab: "streams" })}>All Streams</button>
          </span>
        </div>
        <ul className={`${card} divide-y px-3 ${hair}`}>
          {v.find.map(f => (
            <li key={f.key}>
              <button type="button" onClick={() => dispatch(open(f.open))} className="flex min-h-12 w-full items-center justify-between gap-3 py-1 text-left">
                <span className="min-w-0 truncate text-sm font-medium">{f.title}</span>
                <span className="shrink-0 text-xs">{f.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <nav aria-label="More" className="flex flex-wrap gap-x-5">
        {link(v.whatIfLabel, "whatif")}
        {link("Win and loss limits", "details")}
        {link("Liquidity", "liquidity")}
        <button type="button" className="min-h-10 text-sm underline underline-offset-2" onClick={() => dispatch({ type: "about" })}>
          How things settle
        </button>
      </nav>
      {v.panel === "whatif" && (
        <div className={`${card} space-y-2 p-3`}>
          {v.whatIfGames.length === 0 ? (
            <p className="text-sm">No open Games to try.</p>
          ) : (
            <>
              <p className="text-sm">Pick a result for each Game. Nothing is priced or placed.</p>
              {v.whatIfGames.map(g => (
                <div key={g.gameId} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="basis-full">{g.title}</span>
                  {g.options.map(o => (
                    <button
                      key={o.result}
                      type="button"
                      aria-pressed={o.selected}
                      onClick={() => dispatch({ type: "what-if", gameId: g.gameId, result: o.result })}
                      className={`gl-press min-h-10 rounded-[6px] border px-3 ${hair} ${o.selected ? selectedFill : ""}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {v.panel === "details" && (
        <div className={`${card} p-3`}>
          <div className="flex flex-wrap gap-4">
            <Line l={v.exposure.real} />
            {v.exposure.demo && <Line l={v.exposure.demo} />}
          </div>
          {v.exposure.whatIfText && <p className="mt-2 border-t pt-2 text-sm">{v.exposure.whatIfText}</p>}
        </div>
      )}
      {v.panel === "liquidity" && (
        <div className={`${card} p-3`}>
          {v.liquidityVault ? (
            <section aria-label="Liquidity">
              <H2>Liquidity</H2>
              <dl className="grid grid-cols-2 gap-1 text-sm">
                {v.liquidityVault.rows.map(row => (
                  <div key={row.label} className="contents">
                    <dt>{row.label}</dt>
                    <dd className={`${num} text-right`}>{row.value}</dd>
                  </div>
                ))}
              </dl>
              <h3 className="mt-3 text-sm font-medium">Queued actions</h3>
              {v.liquidityVault.queued.length > 0 ? (
                <ul className="text-sm">{v.liquidityVault.queued.map((action, i) => <li key={i}>{action}</li>)}</ul>
              ) : <p className="text-sm">No queued actions.</p>}
            </section>
          ) : v.liquidity.length === 0 ? (
            <p className="text-sm">No liquidity positions.</p>
          ) : (
            <>
              <p className="mb-1 flex items-center gap-2 text-sm font-medium">Liquidity <Badge tone="demo">Demo</Badge></p>
              <p className="mb-1 text-xs">Per-market positions. Not in your totals.</p>
              {v.liquidity.map(l => (
                <button key={l.key} type="button" onClick={() => dispatch(open(l.open))} className="flex min-h-11 w-full items-center justify-between border-t py-2 text-left text-sm">
                  <span>{l.title}<br /><span className="text-xs">{l.sub}</span></span>
                  <span className={num}>{l.state}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
      {v.whatIfNote && (
        <p className="text-sm">
          {v.whatIfNote}{" "}
          <button type="button" className="underline" onClick={() => dispatch({ type: "clear-what-if" })}>Clear</button>
        </p>
      )}
    </div>
  );
}
