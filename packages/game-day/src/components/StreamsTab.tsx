import type { Action, MarketCardView, PlayerView, StreamsView } from "~/screen-model";
import { Badge, ChipBadge, RehearsalNotice, Spark, card, ghostButton, hair, moneyColor, num, selectedFill, sideColor } from "./kit";

type Dispatch = (a: Action) => void;

function MarketCard({ m, dispatch, forkPreview }: { m: MarketCardView; dispatch: Dispatch; forkPreview: boolean }) {
  return (
    <article className={`${card} p-3`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">{m.title}</h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm">
            <ChipBadge chip={m.state} />
            {!forkPreview && <Badge tone="demo">Demo</Badge>}
          </p>
        </div>
        {m.chance && (
          <div className="text-right">
            <p className={`${num} text-3xl font-semibold leading-none`}>{m.chance}</p>
            <p className="text-xs">chance YES</p>
          </div>
        )}
      </div>
      {m.history.length > 1 && <div className="mt-2"><Spark data={m.history} w={300} h={44} /></div>}
      {m.note && <p className="mt-2 text-sm">{m.note}</p>}
      {m.sampleLine && <p className={`${num} mt-1 text-sm`}>{m.sampleLine}</p>}
      {m.streamerPosition && <p className="mt-1 text-sm">{m.streamerPosition}</p>}
      {m.buttons && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {m.buttons.map(b => (
            <button
              key={b.side}
              type="button"
              onClick={() => dispatch({ type: "open-market", id: m.id, side: b.side })}
              className={`gl-press min-h-12 rounded-[6px] border text-base font-semibold ${hair}`}
              style={{ color: sideColor(b.side) }}
            >
              {b.label}
            </button>
          ))}
        </div>
      )}
      {m.position && (
        <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2 text-sm" style={{ borderColor: "rgba(128,128,128,.25)" }}>
          <span>
            {m.position.text}{" "}
            <span className={num} style={{ color: moneyColor(m.position.pl) }}>{m.position.pl.text}</span>
          </span>
          {m.position.action && (
            <button
              type="button"
              onClick={() => dispatch(m.position!.action!.intent)}
              className={`${ghostButton} !min-h-10 !px-3`}
            >
              {m.position.action.label}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function Player({ v, viewers }: { v: PlayerView; viewers: string | null }) {
  const frame = "relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-[6px] bg-[#1c1c1a] text-white";
  const live = <span className="absolute left-2 top-2 rounded-[4px] bg-[#e74c3c] px-1.5 py-0.5 text-xs font-semibold">LIVE</span>;
  if (v.kind === "embed") {
    return (
      <div className={frame}>
        <iframe src={v.src} title={v.title} className="size-full border-0" allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      </div>
    );
  }
  if (v.kind === "link") {
    return (
      <div className={frame}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {v.thumbnail && <img src={v.thumbnail} alt="" className="absolute inset-0 size-full object-cover opacity-60" />}
        {live}
        <span className="absolute right-2 top-2 text-xs">{viewers}</span>
        <a href={v.href} target="_blank" rel="noopener noreferrer" className="relative min-h-11 rounded-[6px] bg-white px-4 py-2.5 text-sm font-semibold text-black">{v.label}</a>
      </div>
    );
  }
  return (
    <div className={frame}>
      {live}
      <span className="absolute right-2 top-2 text-xs">{viewers}</span>
      <span className="text-sm opacity-80">{v.label}</span>
    </div>
  );
}

export function StreamsTab({ v, dispatch }: { v: StreamsView; dispatch: Dispatch }) {
  const s = v.stream;
  if (!s) return null;
  return (
    <div className="mx-auto w-full max-w-xl space-y-3 p-3 pb-24">
      <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label={v.tabs.some(t => t.rehearsal) ? "Streams" : "Live Streams"}>
        {v.tabs.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.selected}
            onClick={() => dispatch({ type: "stream", id: t.id })}
            className={`gl-press min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium ${hair} ${t.selected ? selectedFill : ""}`}
          >
            {t.coin}{t.rehearsal && " · Rehearsal"}
            {t.held && <span aria-label="you hold a position" className="ml-1.5 inline-block size-2 rounded-full bg-[#e0a100] align-middle" />}
          </button>
        ))}
      </div>
      {s.rehearsal && <RehearsalNotice v={s.rehearsal} />}
      {s.player && <Player v={s.player} viewers={s.viewers} />}
      <div className="text-sm">
        <p><b>{s.byline}</b>{s.nextClose && <span> · {s.nextClose}</span>}</p>
        {s.holdNote && (
          <p className="mt-1">
            {s.holdNote}
            {s.holdBadge && <> <Badge tone="demo">{s.holdBadge}</Badge></>}
          </p>
        )}
      </div>
      <div className="space-y-3">
        {s.markets.map(m => <MarketCard key={m.id} m={m} dispatch={dispatch} forkPreview={v.forkPreview} />)}
      </div>
      <p className="text-sm">
        {v.forkPreview ? "Settled by Reading." : "Demo markets on a test network, settled by our crank from Readings."}{" "}
        <button type="button" className="underline" onClick={() => dispatch({ type: "about" })}>How things settle</button>
      </p>
    </div>
  );
}
