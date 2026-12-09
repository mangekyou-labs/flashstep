import { aboutSettlement, KNOWN_RISKS, settlementConfigFromEnv } from "~/settlement/settlement";
import { card, num } from "./kit";

export function KnownRisks() {
  return (
    <section aria-label="Known risks">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide">Known risks</h2>
      <ol className={`${card} list-decimal space-y-2 py-3 pl-8 pr-3 text-sm`}>
        {KNOWN_RISKS.map(r => <li key={r}>{r}</li>)}
      </ol>
      <p className="mt-2 text-xs opacity-70">This is a statement of posture, not a claim that it is enough, and none of it is legal advice.</p>
    </section>
  );
}

export function SettlementPage({ showAbout }: { showAbout: boolean }) {
  const about = aboutSettlement(
    settlementConfigFromEnv({
      NEXT_PUBLIC_READINGS_PROGRAM: process.env.NEXT_PUBLIC_READINGS_PROGRAM,
      NEXT_PUBLIC_PREDICT_PROGRAM: process.env.NEXT_PUBLIC_PREDICT_PROGRAM,
      NEXT_PUBLIC_READINGS_UPGRADE_AUTHORITY: process.env.NEXT_PUBLIC_READINGS_UPGRADE_AUTHORITY,
      NEXT_PUBLIC_PREDICT_UPGRADE_AUTHORITY: process.env.NEXT_PUBLIC_PREDICT_UPGRADE_AUTHORITY,
      NEXT_PUBLIC_CRANK_KEYS: process.env.NEXT_PUBLIC_CRANK_KEYS,
    }),
  );
  return (
    <main className="mx-auto max-w-xl space-y-6 p-4">
      <a href="/" className="text-sm underline">Back to Game day</a>
      <h1 className="text-xl font-semibold">{showAbout ? "How things settle" : "Known risks"}</h1>
      {showAbout && (
        <section aria-label="About settlement" className="space-y-3 text-sm">
          <p>Games settle when Polymarket's result reaches Jupiter. Streams settle from Readings the Crank files from public Samples, and each can be checked in your browser.</p>
          <ul className={`${card} divide-y px-3`} style={{ borderColor: "rgba(128,128,128,.25)" }}>
            {about.programs.map(p => (
              <li key={p.name} className="py-2">
                <p className="font-medium">{p.name}</p>
                <p className={`${num} break-all text-xs`}>{p.id}</p>
                <p className="text-xs">Upgrade authority: <span className={num}>{p.upgradeAuthority}</span></p>
              </li>
            ))}
            <li className="py-2">
              <p className="font-medium">Crank keys</p>
              {about.crankKeys.length === 0 ? <p className="text-xs">{about.crankNote}</p> : (
                <>
                  <p className="text-xs">{about.crankNote}</p>
                  {about.crankKeys.map(k => <p key={k} className={`${num} break-all text-xs`}>{k}</p>)}
                </>
              )}
            </li>
          </ul>
        </section>
      )}
      <KnownRisks />
    </main>
  );
}
