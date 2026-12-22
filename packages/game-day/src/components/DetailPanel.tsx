import { useEffect, useRef, useState } from "react";
import type { ShareCard } from "~/share/card";
import { ShareCardPreview, ShareSheet } from "./ShareSheet";
import type { Action, DetailView, TicketView } from "~/screen-model";
import { Badge, ChipBadge, NO_COLOR, RehearsalNotice, Sheet, Spark, YES_COLOR, card, fieldClass, ghostButton, hair, inkButton, num, selectedFill, sideColor } from "./kit";

type Dispatch = (a: Action) => void;
type Detail = DetailView;
type TicketTarget = { kind: "game" | "market"; id: string };

type Trade = Extract<Detail, { kind: "market" }>["trade"];

const Spinner = () => <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />;

/** The button that places an order, claims or redeems. While a trade runs it shows the step and can't be tapped again. */
function TradeButton({ label, disabled, trade, onClick }: { label: string; disabled?: boolean; trade?: Trade; onClick: () => void }) {
  const running = trade?.state === "running";
  return (
    <button type="button" disabled={disabled || running} aria-busy={running} onClick={onClick} className={`${inkButton} mt-2 w-full gap-2 ${running ? "!cursor-wait !opacity-80" : ""}`}>
      {running && <Spinner />}
      {running ? trade.text : label}
    </button>
  );
}

/** `onButton`: a trade button is on screen and shows the running step. Without one, such as when the market closes mid-trade, it shows here. */
function TradeResult({ trade, onButton }: { trade: Trade; onButton: boolean }) {
  return (
    <div role="status">
      {trade?.state === "running" && (onButton
        ? <span className="sr-only">{trade.text}</span>
        : <p className="mt-2 flex items-center gap-2 rounded-[6px] border p-2 text-sm font-medium"><Spinner />{trade.text}</p>)}
      {trade && trade.state !== "running" && (
        <p className="mt-2 rounded-[6px] border p-2 text-sm font-medium" style={{ color: trade.state === "done" ? YES_COLOR : NO_COLOR }}>
          {trade.state === "done" ? "✓ " : ""}{trade.text}
        </p>
      )}
    </div>
  );
}

function Ticket({ t, target, trade, dispatch }: { t: TicketView; target: TicketTarget; trade?: Trade; dispatch: Dispatch }) {
  const b = t.button;
  const click = () => {
    const amount = Number(t.amountText) || 0;
    const byKind: Record<typeof b.kind, Action | null> = {
      buy: { type: "buy", target, amount },
      sell: { type: "sell", target, amount },
      "sign-in": { type: "sign-in" },
      faucet: { type: "faucet" },
      deposit: { type: "deposit" },
      "first-trade": { type: "first-trade" },
      none: null,
    };
    const a = byKind[b.kind];
    if (a) dispatch(a);
  };
  return (
    <div className={`${card} p-3`}>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold">{t.title}</p>
        {t.currency === "Demo USDC" && <Badge tone="demo">Demo USDC</Badge>}
      </div>
      {t.mode === "buy" && (
        <>
          <label className="block text-xs opacity-70" htmlFor="amt">Amount ({t.currency})</label>
          <input id="amt" inputMode="decimal" className={fieldClass} value={t.amountText} onChange={e => dispatch({ type: "amount", text: e.target.value })} />
          <div className="mt-1 flex gap-1">
            {t.quickAmounts.map(v => (
              <button key={v} type="button" onClick={() => dispatch({ type: "amount", text: String(v) })} className={`${ghostButton} !min-h-8 flex-1 !px-1 text-xs`}>${v}</button>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs">
            <span className="opacity-70">Slippage</span>
            {t.slippage.map(s => (
              <button key={s.pct} type="button" aria-pressed={s.selected} onClick={() => dispatch({ type: "slippage", pct: s.pct })} className={`min-h-8 rounded-[6px] border px-2 ${hair} ${s.selected ? selectedFill : ""}`}>{s.pct}%</button>
            ))}
          </div>
        </>
      )}
      <div className="mt-3 rounded-[6px] bg-black/[.04] p-2 text-xs dark:bg-white/[.06]" aria-live="polite">
        <p className="mb-1 font-medium">Preview</p>
        {t.previewError ? (
          <p>{t.previewError}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-y-0.5">
            {t.rows.map(r => (
              <div key={r.label} className="contents">
                <dt className="opacity-70">{r.label}</dt>
                <dd className={`${num} text-right`}>{r.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {t.disclosure && (
        <div className="mt-3 rounded-[6px] border p-2 text-xs" role="region" aria-label={t.disclosure.title}>
          <p className="mb-1 font-medium">{t.disclosure.title}</p>
          <ul className="list-disc space-y-1 pl-4">
            {t.disclosure.points.map(p => <li key={p}>{p}</li>)}
          </ul>
        </div>
      )}
      {t.warning && <p className="mt-3 text-sm font-medium" style={{ color: NO_COLOR }}>{t.warning}</p>}
      <TradeButton label={b.label} disabled={b.disabled} trade={trade} onClick={click} />
      {b.note && <p className="mt-1 text-[11px] opacity-70">{b.note}</p>}
    </div>
  );
}

function Report({ r, marketId, dispatch }: { r: NonNullable<Extract<Detail, { kind: "market" }>["report"]>; marketId: string; dispatch: Dispatch }) {
  return (
    <section className={`${card} mt-3 p-3 text-xs`} aria-label="Report and Readings">
      {r.splitLabel && <p className="mb-1 text-sm font-semibold">{r.splitLabel}</p>}
      {r.payLine && <p className="mb-2">{r.payLine}</p>}
      <ul className="space-y-1">
        {r.readings.map((x, i) => (
          <li key={x.label}>
            <a className="underline" href={r.links[i].href} target="_blank" rel="noreferrer">{x.label}</a>
            {": "}<span className={num}>{x.sampleCount}, median {x.median}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 opacity-80">{r.rule}</p>
      {r.topUp && (
        <div className="mt-2">
          <p className="font-medium">{r.topUp.summary}</p>
          <ul className="list-disc pl-4">{r.topUp.holders.map(h => <li key={h} className={num}>{h}</li>)}</ul>
        </div>
      )}
      {r.check && <button type="button" disabled={r.check.state === "running"} onClick={() => dispatch({ type: "check", marketId })} className={`${ghostButton} mt-2 w-full`}>{r.check.label}</button>}
      {r.check?.message && <p role="status" className="mt-1 font-medium" style={r.check.state === "disagrees" ? { color: NO_COLOR } : undefined}>{r.check.message}</p>}
      <p className="mt-2 opacity-70">{r.unresolvedNote}</p>
    </section>
  );
}

function WhoSettles({ w }: { w: { title: string; body: string; worstCase: string } }) {
  return (
    <details className="mb-2 text-xs">
      <summary className="cursor-pointer underline">{w.title}</summary>
      <p className="mt-1">{w.body}</p>
      <p className="mt-1 font-medium">{w.worstCase}</p>
    </details>
  );
}

export function DetailPanel({ d, dispatch, preview }: { d: Detail; dispatch: Dispatch; preview?: ShareCard }) {
  const [sharing, setSharing] = useState(false);
  const shareTrigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!sharing && restoreFocus.current) shareTrigger.current?.focus();
  }, [sharing]);
  const close = () => dispatch({ type: "close-detail" });
  const stopSharing = () => {
    restoreFocus.current = true;
    setSharing(false);
  };
  const shareButton = <button ref={shareTrigger} type="button" className={ghostButton} onClick={() => setSharing(true)}>Share</button>;
  const sharedCard = preview && <ShareCardPreview preview={preview} label="Shared card" />;
  if (sharing) {
    return (
      <Sheet title="Share" onClose={stopSharing} onEscape={stopSharing}>
        <ShareSheet kind={d.kind} id={d.id} options={d.share} />
      </Sheet>
    );
  }
  if (d.kind === "game") {
    return (
      <Sheet title={d.title} onClose={close}>
        {sharedCard}
        <div className="flex items-center justify-between text-xs">
          <span className="opacity-70">{d.league}</span>
          <ChipBadge chip={d.chip} />
        </div>
        <p className="my-2 text-center text-3xl font-semibold">
          <span className="text-base">{d.score.home}</span> <span className={num}>{d.score.mid}</span> <span className="text-base">{d.score.away}</span>
        </p>
        <p className="mb-2 text-xs">{d.settleLabel}</p>
        <WhoSettles w={d.whoSettles} />
        {d.regionNote && <p className="mb-2 rounded-[6px] border border-[#c0392b] p-2 text-xs">{d.regionNote}</p>}
        {d.results && (
          <div className="mb-2 flex gap-1" role="group" aria-label="Result">
            {d.results.map(r => (
              <button key={r.result} type="button" aria-pressed={r.selected} onClick={() => dispatch({ type: "pick-result", result: r.result })} className={`gl-press flex-1 rounded-[6px] border p-2 text-xs ${hair} ${r.selected ? "ring-2 ring-[#1c1c1a] dark:ring-[#f3f4f2]" : ""}`}>
                {r.label}<br /><span className={`${num} font-semibold`}>{r.price}</span>
              </button>
            ))}
          </div>
        )}
        {d.sides && (
          <div className="mb-2 grid grid-cols-2 gap-1">
            {d.sides.map(s => (
              <button key={s.side} type="button" aria-pressed={s.selected} onClick={() => dispatch({ type: "pick-side", side: s.side })} className={`gl-press min-h-10 rounded-[6px] border text-sm font-medium ${hair} ${s.selected ? "bg-black/[.07] dark:bg-white/10" : ""}`} style={{ color: sideColor(s.side) }}>{s.side}</button>
            ))}
          </div>
        )}
        {d.ticket && <Ticket t={d.ticket} target={{ kind: "game", id: d.id }} dispatch={dispatch} />}
        {d.settled && (
          <div className="my-2 rounded-[6px] border p-2 text-sm">
            <p>{d.settled.text}</p>
            {d.settled.note && <p className="mt-1 text-xs opacity-70">{d.settled.note}</p>}
            {d.settled.claim && <button type="button" className={`${inkButton} mt-2 w-full`} onClick={() => dispatch({ type: "claim-game", gameId: d.id })}>{d.settled.claim}</button>}
          </div>
        )}
        {d.more.length > 0 && (
          <section aria-label="Live Games" className="mt-3 space-y-1">
            <h3 className="text-sm font-semibold">Live Games</h3>
            {d.more.map(g => (
              <button key={g.id} type="button" className={`${ghostButton} w-full justify-between gap-2 text-left`} onClick={() => dispatch({ type: "open-game", id: g.id })}>
                <span>{g.title}</span><span className={num}>{g.score}</span>
              </button>
            ))}
          </section>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {shareButton}
          {d.follows.map(f => (
            <button key={f.name} type="button" className={ghostButton} onClick={() => dispatch({ type: "toggle-follow", name: f.name })}>{f.label}</button>
          ))}
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title={d.title} onClose={close}>
      {sharedCard}
      {d.rehearsal && <RehearsalNotice v={d.rehearsal} className="mb-3" />}
      <div className="flex flex-wrap items-center gap-2">
        {d.badges.map((b, i) => <Badge key={b} tone={i === 0 ? "demo" : "ink"}>{b}</Badge>)}
      </div>
      <p className={`${num} my-2 text-4xl font-semibold`}>
        {d.chance} <span className="text-sm font-normal opacity-60">{d.chanceLabel}</span>
      </p>
      {d.history.length > 1 && <div className="mb-2"><Spark data={d.history} w={360} h={70} /></div>}
      {d.note && <p className="mb-2 rounded-[6px] border p-2 text-xs">{d.note}</p>}
      <p className="mb-2 text-[11px] opacity-80">{d.settleLabel}{d.resolver && <> <span className={num}>{d.resolver}</span></>}</p>
      <WhoSettles w={d.whoSettles} />
      {d.sides && (
        <div className="mb-2 grid grid-cols-2 gap-1">
          {d.sides.map(s => (
            <button key={s.side} type="button" aria-pressed={s.selected} onClick={() => dispatch({ type: "pick-side", side: s.side })} className={`gl-press min-h-10 rounded-[6px] border text-sm font-medium ${hair} ${s.selected ? "bg-black/[.07] dark:bg-white/10" : ""}`} style={{ color: s.side === "YES" ? YES_COLOR : NO_COLOR }}>{s.label}</button>
          ))}
        </div>
      )}
      {d.ticket && <Ticket t={d.ticket} target={{ kind: "market", id: d.id }} trade={d.trade} dispatch={dispatch} />}
      <TradeResult trade={d.trade} onButton={!!(d.ticket || d.position?.claim || d.position?.redeem)} />
      {d.position && (
        <div className="mt-2 text-xs">
          <p>{d.position.text}</p>
          {d.position.claim && <TradeButton label={d.position.claim} trade={d.trade} onClick={() => dispatch({ type: "claim-market", marketId: d.id })} />}
          {d.position.redeem && (
            <>
              <TradeButton label={d.position.redeem.label} trade={d.trade} onClick={() => dispatch({ type: "redeem-pairs", marketId: d.id })} />
              <p className="mt-1">{d.position.redeem.note}</p>
            </>
          )}
        </div>
      )}
      {d.liquidity && <p className="mt-2 rounded-[6px] border p-2 text-xs">{d.liquidity}</p>}
      {d.report && <Report r={d.report} marketId={d.id} dispatch={dispatch} />}
      {d.more.length > 0 && (
        <section aria-label="Live Stream markets" className="mt-3 space-y-1">
          <h3 className="text-sm font-semibold">Live Stream markets</h3>
          {d.more.map(m => (
            <button key={m.id} type="button" className={`${ghostButton} w-full justify-between gap-2 text-left`} onClick={() => dispatch({ type: "open-market", id: m.id })}>
              <span>{m.title}</span><span className={num}>{m.price}</span>
            </button>
          ))}
        </section>
      )}
      {d.stream && (
        <div className={`${card} mt-3 p-3 text-xs`}>
          <p className="font-medium">{d.stream.byline}</p>
          {d.stream.holdNote && <p className="mt-1 opacity-70">{d.stream.holdNote}</p>}
        </div>
      )}
      <div className="mt-3">{shareButton}</div>
    </Sheet>
  );
}
