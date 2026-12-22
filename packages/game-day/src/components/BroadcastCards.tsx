import { REHEARSAL } from "~/streams/rehearsal";
import { type BroadcastState, resultText, shortMarketUrl } from "~/streams/broadcast";

export function BroadcastCards({
  origin,
  markets,
  qr,
  onCopy,
  synthetic = false,
}: {
  origin: string;
  markets: BroadcastState[];
  qr: Record<string, string>;
  onCopy?: (market: BroadcastState) => void;
  /** A synthetic Streamer's markets: say so above them. */
  synthetic?: boolean;
}) {
  return (
    <div className="grid gap-2">
      {synthetic && (
        <p role="note" className="rounded-lg border border-[#e6b84a] bg-[#131c17]/95 p-3 text-sm text-[#f4f8f5]">
          <b className="block text-lg text-[#e6b84a]">{REHEARSAL.label}</b>
          {REHEARSAL.note}
        </p>
      )}
      {markets.map(market => {
        const url = shortMarketUrl(origin, market.id);
        return (
          <article key={market.id} className="flex items-center justify-between gap-4 rounded-lg bg-[#131c17]/95 p-3 text-[#f4f8f5]">
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-semibold">{market.title}</h2>
              <p className="flex flex-wrap gap-3 text-lg font-bold tabular-nums">
                {market.outcome ? resultText[market.outcome] : market.yes === null ? "Awaiting result" : (
                  <>
                    <span className="text-[#a5efbd]">YES {market.yes}¢</span>
                    <span className="text-[#ffc5aa]">NO {100 - market.yes}¢</span>
                  </>
                )}
              </p>
              <a className="block break-all text-xs text-[#d6e1d8] underline" href={url} rel="noopener noreferrer" target="_blank">{url.replace(/^https?:\/\//, "")}</a>
              {onCopy && <button type="button" className="min-h-9 rounded border border-white/40 px-2 text-sm" onClick={() => onCopy(market)}>Copy for chat</button>}
            </div>
            {qr[market.id] && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr[market.id]} width={88} height={88} alt="Scan to open the market" className="shrink-0 rounded-sm" />
            )}
          </article>
        );
      })}
    </div>
  );
}
